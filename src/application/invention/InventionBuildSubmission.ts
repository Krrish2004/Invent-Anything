import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisCancelledError } from "../../domain/analysisErrorCore.js";
import { claimBlocks } from "../../domain/invention/inventionClaims.js";
import { upstreamClosure } from "../../domain/invention/inventionBuild.js";
import type { RepeatPolicy } from "../../domain/invention/inventionFlake.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { isExclusiveRun } from "../../domain/invention/inventionTestDiscovery.js";
import { isTestDataFile } from "../../domain/invention/inventionTestData.js";
import { err, ok, type Result } from "../../domain/result.js";
import { existingSourceOf } from "./InventionExistingBuild.js";
import {
  readyToBuild,
  architectureDesignOf,
  type ArchitectureDesign,
} from "./InventionArchitectureGate.js";
import { resolveTests } from "./InventionTestResolution.js";
import { verifyInventionBuild } from "./InventionBuildWorkflow.js";
import { recordBuildDefects } from "./InventionDefectsBuild.js";
import { repeatPolicyOf } from "./InventionRepeatRuns.js";
import type { InventionWorkspaceConfig } from "./InventionStorePorts.js";
import type { BuildGate } from "./InventionReviewGate.js";
import {
  applyAndCommit,
  checkRevision,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
  WorkspaceQueue,
} from "./InventionServiceSupport.js";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

export type InventionBuildSubmission = SubmitInventionBuildInput & {
  /** The committed design used by a dispatched builder, when architecture-first is enabled. */
  readonly expectedDesign?: ArchitectureDesign;
};

/** Map a rule violation to its caller error and pass analysis errors through. */
export const toError = (
  operation: string,
  failure: AnalysisError | InventionViolation,
): AnalysisError =>
  failure instanceof Error ? failure : violationError(operation, failure);

const buildId = (ledger: InventionLedger, id: string): number | null =>
  Object.hasOwn(ledger.nodes, id) ? passingBuildId(ledger.nodes[id]!) : null;

const upstreamRebuilt = (
  loaded: InventionLedger,
  fresh: InventionLedger,
  nodeId: string,
): boolean =>
  upstreamClosure(fresh, nodeId).some(
    (id) => buildId(loaded, id) !== buildId(fresh, id),
  );

const readClaims = async (
  context: InventionServiceContext,
  request: SubmitInventionBuildInput,
): Promise<Result<readonly InventionClaim[] | null, AnalysisError>> => {
  const { store } = context;
  if (store.readClaims === undefined || store.writeClaims === undefined)
    return ok(null);
  const operation = "submit_invention_build";
  const claims = await store.readClaims(request.workspace, operation);
  if (!claims.ok) return claims;
  const blocked = claimBlocks(
    claims.value,
    request.node_id,
    request.agent,
    new Date(),
  );
  return blocked === null
    ? ok(claims.value)
    : err(violationError(operation, blocked));
};

const dropClaims = async (
  context: InventionServiceContext,
  request: SubmitInventionBuildInput,
  claims: readonly InventionClaim[] | null,
): Promise<Result<null, AnalysisError>> =>
  claims === null || context.store.writeClaims === undefined
    ? ok(null)
    : context.store.writeClaims(
        request.workspace,
        claims.filter((claim) => claim.node_id !== request.node_id),
        "submit_invention_build",
      );

const withResolvedTests = async (
  context: InventionServiceContext,
  loaded: InventionLedger,
  request: SubmitInventionBuildInput,
): Promise<Result<SubmitInventionBuildInput, AnalysisError>> => {
  if (
    request.test_command !== undefined ||
    existingSourceOf(loaded, request.node_id) !== undefined
  )
    return ok(request);
  const resolved = await resolveTests(
    context,
    loaded,
    {
      workspace: request.workspace,
      node_id: request.node_id,
      files: [
        ...request.files,
        ...request.edited_files,
        ...request.test_files.filter(isTestDataFile),
      ],
    },
    "submit_invention_build",
  );
  return resolved.ok
    ? ok({
        ...request,
        ...resolved.value,
        test_files: [
          ...new Set([...request.test_files, ...resolved.value.test_files]),
        ],
      })
    : resolved;
};

/** One lane per workspace for test commands its runner marks exclusive; they run one at a time. */
const TEST_LANES = new WorkspaceQueue();

/** Use one configuration read for both policies. Existing leaves only pin. */
const testSettings = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  request: SubmitInventionBuildInput,
): Promise<
  Result<{ alone: boolean; repeat?: RepeatPolicy }, AnalysisError>
> => {
  const { workspace, test_command: command } = request;
  if (
    command === undefined ||
    existingSourceOf(ledger, request.node_id) !== undefined
  )
    return ok({ alone: false });
  const operation = "submit_invention_build";
  const config =
    (await context.store.readConfig?.(workspace, operation)) ??
    ok<InventionWorkspaceConfig>({});
  if (!config.ok) return config;
  const repeat = await repeatPolicyOf(
    context,
    { workspace, operation, command },
    config.value,
  );
  return repeat.ok
    ? ok({
        alone: isExclusiveRun(config.value.test_runner, command),
        repeat: repeat.value,
      })
    : repeat;
};

/** Verify a node's build outside the queue, then record it if upstream held still. */
export const submitBuildInWorkspace = async (
  context: InventionServiceContext,
  request: InventionBuildSubmission,
  signal?: AbortSignal,
  gate?: BuildGate,
): Outcome => {
  const { workspace, node_id } = request;
  const operation = "submit_invention_build";
  const scope = {
    operation,
    workspace,
    ...(request.expected_revision !== undefined && {
      expectedRevision: request.expected_revision,
    }),
  };
  const loaded = await loadInventionLedger(context.store, workspace, operation);
  if (!loaded.ok) return loaded;
  const architecture = await readyToBuild(
    context.store,
    workspace,
    loaded.value,
    operation,
    request.expectedDesign,
  );
  if (!architecture.ok) return architecture;
  const design = architectureDesignOf(loaded.value, node_id);
  const resolved = await withResolvedTests(context, loaded.value, request);
  if (!resolved.ok) return resolved;
  const settings = await testSettings(context, loaded.value, resolved.value);
  if (!settings.ok) return settings;
  const verify = () =>
    verifyInventionBuild(
      context.probe,
      loaded.value,
      resolved.value,
      signal,
      context.store.readCatalog?.bind(context.store),
      context.store.read.bind(context.store),
      settings.value.repeat,
    );
  const verified = settings.value.alone
    ? await TEST_LANES.run(workspace, verify)
    : await verify();
  if (!verified.ok) return err(toError(operation, verified.error));
  const { outcome, report } = verified.value;
  if (gate !== undefined && report.passed) {
    const refusal = await gate(resolved.value);
    if (refusal !== null) return err(refusal);
  }
  return exclusive(context.store, context.queue, scope, async () => {
    const fresh = await loadInventionLedger(
      context.store,
      workspace,
      operation,
    );
    if (!fresh.ok) return fresh;
    const current = checkRevision(scope, fresh.value);
    if (!current.ok) return current;
    const freshArchitecture = await readyToBuild(
      context.store,
      workspace,
      fresh.value,
      operation,
      design,
    );
    if (!freshArchitecture.ok) return freshArchitecture;
    if (upstreamRebuilt(loaded.value, fresh.value, node_id)) {
      const message =
        "An upstream node was rebuilt while this build ran; submit it again.";
      return err(
        violationError(operation, {
          rule: "upstream_changed",
          node_id,
          message,
        }),
      );
    }
    const claims = await readClaims(context, request);
    if (!claims.ok) return claims;
    if (signal?.aborted === true)
      return err(
        new AnalysisCancelledError(operation, { cause: signal.reason }),
      );
    const committed = await applyAndCommit(context, scope, {
      ledger: fresh.value,
      command: { kind: "record_build", node_id, outcome },
      build: report,
    });
    if (!committed.ok) return committed;
    if (outcome.pin === undefined)
      await recordBuildDefects(context, {
        workspace,
        node_id,
        passed: report.passed,
        command: outcome.test_command,
        output: report.output_tail,
      });
    if (!report.passed) return committed;
    const released = await dropClaims(context, request, claims.value);
    return released.ok ? committed : released;
  });
};
