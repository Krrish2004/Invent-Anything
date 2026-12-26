import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { adoptInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { orderUnits } from "../../domain/invention/inventionDependencyGraph.js";
import { dependencyProposal } from "../../domain/invention/inventionDependencyLayout.js";
import type {
  InventionProposedNode,
  InventionResult,
} from "../../domain/invention/inventionResults.js";
import { decisionFromSource } from "../../domain/invention/inventionSourceDecision.js";
import { discoverTestsThroughImporters } from "../../domain/invention/inventionTestDiscovery.js";
import { err, ok, type Result } from "../../domain/result.js";
import { gatherInWorkspace } from "./InventionGatherWorkflow.js";
import {
  changeInWorkspace,
  scopeOf,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";

export const ADOPT_OPERATION = "adopt_invention";
const REVERIFY_LIMIT = 500;
const REVERIFY_TIMEOUT_MS = 900_000;

export type AdoptRequest = z.output<typeof adoptInventionInputSchema>;
export type AdoptOutcome = Promise<Result<InventionResult, AnalysisError>>;
type Rebuilt = NonNullable<InventionResult["rebuilt"]>;
/** A leaf to adopt: its node, main file, dependencies and, for a cycle unit, every file. */
export type AdoptPlacement = {
  readonly leaf_id: string;
  readonly path: string;
  readonly depends_on: readonly string[];
  readonly files?: readonly string[];
};

/** The dependency-ordered proposal for the requested files. */
export const proposeLayout = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  name: string,
): Promise<Result<InventionProposedNode[], AnalysisError>> => {
  const { workspace, files } = request;
  const measured = await context.probe.measure(
    workspace,
    files,
    ADOPT_OPERATION,
  );
  if (!measured.ok) return measured;
  // Type-only imports order nothing, so they must not join files into one unit.
  const read = await context.probe.imports?.(
    workspace,
    files,
    ADOPT_OPERATION,
    {
      valueOnly: true,
    },
  );
  if (read === undefined || !read.ok) return read ?? ok([]);
  const scanned = measured.value.map(({ path, loc }) => ({ path, loc }));
  return ok(dependencyProposal(orderUnits(scanned, read.value), name));
};

/** The adopt placement of a proposed leaf. */
export const leafPlacement = (node: InventionProposedNode): AdoptPlacement => {
  const files = node.files ?? (node.file === undefined ? [] : [node.file]);
  return {
    leaf_id: node.node_id,
    path: files[0] ?? node.title,
    depends_on: node.depends_on ?? [],
    files,
  };
};

export const missingPorts = (context: InventionServiceContext): string[] => {
  const { probe } = context;
  const missing: string[] = [];
  if (probe.describeSource === undefined) missing.push("describeSource");
  if (probe.listTests === undefined) missing.push("listTests");
  if (probe.imports === undefined) missing.push("imports");
  return missing;
};

export const refuse = (missing: readonly string[]) =>
  err<AnalysisError>(
    new AnalysisInputError(
      ADOPT_OPERATION,
      {
        userMessage: `This server cannot adopt files: the probe lacks ${missing.join(", ")}.`,
        conformsToInputContract: true,
      },
      [{ path: ["files"], reason: "invalid_value" }],
    ),
  );

/** The tests that cover each group of files, from the workspace's test listing and the tests' imports. */
export const testsByGroup = async (
  context: InventionServiceContext,
  workspace: string,
  groups: readonly (readonly string[])[],
): Promise<Result<string[][], AnalysisError>> => {
  const { listTests, imports } = context.probe;
  const listed = await listTests?.(workspace, ADOPT_OPERATION);
  if (listed === undefined || !listed.ok)
    return listed ?? ok(groups.map(() => []));
  const read = await imports?.(workspace, listed.value, ADOPT_OPERATION);
  if (read === undefined || !read.ok) return read ?? ok(groups.map(() => []));
  // A helper without tests of its own is verified through its importers' tests.
  const sources = await imports?.(workspace, groups.flat(), ADOPT_OPERATION);
  if (sources !== undefined && !sources.ok) return sources;
  const sourceImports = sources?.value ?? new Map<string, string[]>();
  return ok(
    groups.map((group) =>
      discoverTestsThroughImporters(
        group,
        listed.value,
        read.value,
        sourceImports,
      ),
    ),
  );
};

/** Draft one placement's buildable decision from its source. */
export const draftDecision = async (
  context: InventionServiceContext,
  workspace: string,
  placement: AdoptPlacement,
  tests: readonly string[],
) => {
  const { describeSource, measure } = context.probe;
  const files = placement.files ?? [placement.path];
  const described = await describeSource?.call(
    context.probe,
    workspace,
    files,
    ADOPT_OPERATION,
  );
  if (described === undefined) return refuse(["describeSource"]);
  if (!described.ok) return described;
  const measured = await measure(workspace, files, ADOPT_OPERATION);
  if (!measured.ok) return measured;
  const [first] = described.value;
  const description = {
    path: placement.path,
    doc: first?.doc ?? null,
    exports: described.value.flatMap((one) => one.exports),
    imports: described.value.flatMap((one) => one.imports),
  };
  const loc = measured.value.reduce((sum, file) => sum + file.loc, 0) || 1;
  const decision = decisionFromSource(description, placement, tests, loc);
  return ok(files.length > 1 ? { ...decision, files: [...files] } : decision);
};

/** Gather, then decide, one placed leaf; returns a failure reason or null. */
export const adoptLeaf = async (
  context: InventionServiceContext,
  leaf: {
    readonly workspace: string;
    readonly placement: AdoptPlacement;
    readonly tests: readonly string[];
  },
  signal?: AbortSignal,
): Promise<string | null> => {
  const { workspace, placement, tests } = leaf;
  const reason = (what: string, error: AnalysisError) =>
    `Adopting ${placement.leaf_id} failed at ${what}: ${error.userMessage ?? error.message}`;
  const gathered = await gatherInWorkspace(
    context,
    {
      workspace,
      node_id: placement.leaf_id,
      source: placement.path,
      apply: true,
      depth: 0,
    } as never,
    signal,
  );
  if (!gathered.ok) return reason("gather", gathered.error);
  const decision = await draftDecision(context, workspace, placement, tests);
  if (!decision.ok) return reason("describe", decision.error);
  const decided = await changeInWorkspace(
    context,
    scopeOf("decide_invention_node", { workspace }),
    { kind: "decide", node_id: placement.leaf_id, decision: decision.value },
  );
  return decided.ok ? null : reason("decide", decided.error);
};

/** Reverify with unbuilt nodes included, past failures, until nothing remains, a build fails, or a round makes no progress. */
export const buildRounds = async (
  context: InventionServiceContext,
  request: AdoptRequest,
  signal?: AbortSignal,
): AdoptOutcome => {
  const rebuilt: Rebuilt = [];
  for (;;) {
    const round = await reverifyInWorkspace(
      context,
      {
        workspace: request.workspace,
        limit: REVERIFY_LIMIT,
        require_red: request.require_red,
        timeout_ms: REVERIFY_TIMEOUT_MS,
        concurrency: request.concurrency,
        include_unbuilt: true,
        keep_going: true,
      } as never,
      signal,
    );
    if (!round.ok) return round;
    const done = round.value.rebuilt ?? [];
    rebuilt.push(...done);
    // keep_going builds everything that does not depend on a failure, so a failure ends the rounds.
    const finished =
      done.length === 0 ||
      (round.value.limitations?.length ?? 0) > 0 ||
      (round.value.remaining?.length ?? 0) === 0;
    if (finished) return ok({ ...round.value, rebuilt });
  }
};
