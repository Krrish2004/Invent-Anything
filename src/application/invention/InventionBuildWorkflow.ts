import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  admitBuild,
  checkBuildFiles,
  upstreamClosure,
} from "../../domain/invention/inventionBuild.js";
import { isBootTestData } from "../../domain/invention/inventionBootTestCommand.js";
import type { RepeatPolicy } from "../../domain/invention/inventionFlake.js";
import {
  INVENTION_MAX_BUILD_TEST_FILES,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import { violation } from "../../domain/invention/inventionModel.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import { bootInputsOf, plainTestPath } from "./InventionBootInputs.js";
import {
  auditImports,
  inCheckRoot,
  digestInterface,
  measureEdits,
  requireMutation,
  requireRed,
} from "./InventionBuildChecks.js";
import type { ResolvedBuildRequest } from "./InventionBuildChecks.js";
import { checkReuse, type ReadCatalog } from "./InventionBuildReuse.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { checkMount } from "./InventionBuildMount.js";
import type { MountedFrom, ReadLedger } from "./InventionBuildMount.js";
import { isSpilled } from "../../domain/invention/inventionBuildFileRules.js";
import {
  existingSourceOf,
  verifyExistingBuild,
} from "./InventionExistingBuild.js";
import { buildVerdict, testPassed } from "./InventionBuildVerdict.js";
import type { InventionBuildVerification } from "./InventionBuildVerdict.js";
import { runRepeated } from "./InventionRepeatRuns.js";

export type { InventionBuildProbe } from "./InventionBuildChanges.js";
export { changedBuildNodes } from "./InventionBuildChanges.js";
export type { InventionBuildVerification } from "./InventionBuildVerdict.js";

const OPERATION = "submit_invention_build";

type Failure = AnalysisError | InventionViolation;

const mountedOrigin = (from: MountedFrom | undefined) =>
  from === undefined ? {} : { mounted_from: from };

const refuseChangedUpstream = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: SubmitInventionBuildInput,
): Promise<Result<null, InventionViolation>> => {
  const changed = await changedBuildNodes(
    probe,
    request.workspace,
    ledger,
    upstreamClosure(ledger, request.node_id),
  );
  return changed.length === 0
    ? ok(null)
    : violation(
        "upstream_changed",
        request.node_id,
        `Files of upstream nodes ${changed.join(", ")} changed since they were verified; rebuild them first.`,
      );
};

/** Verify one node's build: admit, measure, check size and imports, detect upstream changes, check catalog reuse, require red and mutation (in a sandbox when isolated), run the tests, then digest the interface. */
// oxlint-disable-next-line eslint/max-params -- keep the existing readers and allow a repeat policy
export const verifyInventionBuild = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: SubmitInventionBuildInput,
  signal?: AbortSignal,
  readCatalog?: ReadCatalog,
  readLedger?: ReadLedger,
  repeat?: RepeatPolicy,
): Promise<Result<InventionBuildVerification, Failure>> => {
  const { node_id: nodeId, test_command: command } = request;
  const admitted = admitBuild(ledger, nodeId);
  if (!admitted.ok) return admitted;
  const existing = existingSourceOf(ledger, nodeId);
  if (existing !== undefined)
    return verifyExistingBuild(probe, ledger, request, existing);
  if (command === undefined)
    return err(
      new AnalysisInputError(OPERATION, {
        userMessage:
          "Give test_command, or declare a test runner in .ia/config.json so IA can resolve this node's tests.",
      }),
    );
  const boot = await bootInputsOf(probe, request, OPERATION);
  if (boot.listed?.ok === false) return boot.listed;
  const required = new Set(boot.required);
  const isInput = (path: string) =>
    isBootTestData(path) || required.has(plainTestPath(path));
  const extraTests = [
    ...request.files.filter(isInput),
    ...request.edited_files.filter(isInput),
    ...required,
    ...(boot.listed?.value.filter(boot.uses) ?? []),
  ];
  const supplied = new Set(request.test_files.map(plainTestPath));
  const test_files = [
    ...request.test_files,
    ...[...new Set(extraTests.map(plainTestPath))].filter(
      (path) => !supplied.has(path),
    ),
  ];
  if (test_files.length > INVENTION_MAX_BUILD_TEST_FILES)
    return err(
      new AnalysisInputError(OPERATION, {
        userMessage: `This build resolves ${test_files.length} test files and boot inputs. A build can record at most ${INVENTION_MAX_BUILD_TEST_FILES}.`,
      }),
    );
  return verifyWithCommand(
    probe,
    ledger,
    {
      ...request,
      files: request.files.filter((path) => !isInput(path)),
      edited_files: request.edited_files.filter((path) => !isInput(path)),
      test_files,
      test_command: command,
    },
    signal,
    { readCatalog, readLedger, repeat },
  );
};

// oxlint-disable-next-line eslint/max-params -- mirrors verifyInventionBuild's contract
const verifyWithCommand = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: ResolvedBuildRequest,
  signal: AbortSignal | undefined,
  readers: {
    readCatalog?: ReadCatalog | undefined;
    readLedger?: ReadLedger | undefined;
    repeat?: RepeatPolicy | undefined;
  },
): Promise<Result<InventionBuildVerification, Failure>> => {
  const { readCatalog, readLedger, repeat } = readers;
  const { workspace, node_id: nodeId, test_command: command } = request;
  const files = await probe.measure(workspace, request.files, OPERATION);
  if (!files.ok) return files;
  const testFiles = await probe.measure(
    workspace,
    request.test_files,
    OPERATION,
  );
  if (!testFiles.ok) return testFiles;
  const edited = await measureEdits(probe, ledger, request);
  if (!edited.ok) return edited;
  const implementation = [...files.value, ...edited.value];
  const checked = checkBuildFiles(ledger, nodeId, implementation);
  if (!checked.ok) return checked;
  const audited = await auditImports(probe, ledger, request, implementation);
  if (!audited.ok) return audited;
  const unchanged = await refuseChangedUpstream(probe, ledger, request);
  if (!unchanged.ok) return unchanged;
  const reused = await checkReuse(readCatalog, ledger, nodeId, implementation);
  if (!reused.ok) return reused;
  const mountedFrom = await checkMount(readLedger, probe, ledger, nodeId);
  if (!mountedFrom.ok) return mountedFrom;
  const checks = await inCheckRoot(probe, request, async (root) => {
    const inRoot = {
      ...request,
      workspace: root,
      test_files: [
        ...request.test_files,
        ...testFiles.value.map(({ path }) => path),
      ],
    };
    const red = await requireRed(probe, inRoot, implementation, signal);
    if (!red.ok) return red;
    return requireMutation(probe, inRoot, implementation, signal);
  });
  if (!checks.ok) return checks;
  const run = await runRepeated(
    (aborted) => probe.runTest(workspace, command, request.timeout_ms, aborted),
    { command, policy: repeat ?? { passes: 1, retries: 0 } },
    signal,
  );
  if (!run.ok) return err(run.error);
  const digest = testPassed(run.value)
    ? await digestInterface(probe, workspace, implementation)
    : ok(undefined);
  if (!digest.ok) return digest;
  const verdict = buildVerdict({
    files: implementation,
    test_files: testFiles.value,
    test_command: command,
    run: run.value,
  });
  return ok({
    outcome: {
      ...verdict.outcome,
      ...(digest.value !== undefined && { interface_digest: digest.value }),
      ...(checks.value !== undefined && { mutation: checks.value }),
      ...(reused.value !== undefined && { reused_from: reused.value }),
      ...mountedOrigin(mountedFrom.value),
    },
    report: {
      ...verdict.report,
      ...(checks.value !== undefined && { mutation: checks.value }),
      ...(reused.value !== undefined && { reused_from: reused.value }),
      ...mountedOrigin(mountedFrom.value),
      ...(isSpilled(verdict.report.loc) && { spilled: true }),
    },
  });
};
