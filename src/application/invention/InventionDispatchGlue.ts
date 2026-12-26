import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { endToEndGaps } from "../../domain/invention/inventionEndToEnd.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { InventionNextAction } from "../../domain/invention/inventionNextAction.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionReverifyRequests.js";
import {
  decompositionClosed,
  inventionStatuses,
} from "../../domain/invention/inventionStatus.js";
import { ok, type Result } from "../../domain/result.js";
import { stopsCall, type LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { rebuildReasonOf } from "./InventionReverifySubmission.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  loadInventionLedger,
  parseInventionRequest,
} from "./InventionServiceSupport.js";

const OPERATION = "dispatch_invention";

/** What one glue pass may build: the workspace, the node filter, the row budget and the splits to leave alone. */
type GlueRequest = {
  readonly workspace: string;
  readonly node_ids?: readonly string[] | undefined;
  readonly limit: number;
  readonly skip?: ReadonlySet<string> | undefined;
};

/** What a failed glue row says when the rebuild gave no reason of its own. */
const failedText = (nodeId: string): string =>
  `Split ${nodeId}'s integration test failed.`;

/**
 * True for a split the glue step builds: integration `tests`, or integration unset (IA reads that
 * as "needs its own build") with something to run, a decided test command or a recorded build.
 * A split with integration `none` completes with its children and is never built.
 */
const buildsAsGlue = (node: InventionNode): boolean => {
  const { decision } = node;
  if (decision?.kind !== "split" || decision.integration === "none")
    return false;
  return (
    decision.integration === "tests" ||
    decision.test_command !== undefined ||
    node.build != null
  );
};

/** The glue splits of the ledger: only those in `node_ids` when given, and none of those in `skip`. */
const gluedSplits = (
  ledger: InventionLedger,
  request: GlueRequest,
): string[] => {
  const only =
    request.node_ids === undefined ? undefined : new Set(request.node_ids);
  return Object.values(ledger.nodes)
    .filter(
      (node) =>
        buildsAsGlue(node) &&
        (only?.has(node.node_id) ?? true) &&
        request.skip?.has(node.node_id) !== true,
    )
    .map((node) => node.node_id);
};

/** The row of one split reverify rebuilt; a failed one carries the reason reverify gave for it. */
const glueRow = (
  entry: { readonly node_id: string; readonly passed: boolean },
  reasons: readonly string[],
): LeafOutcome => ({
  node_id: entry.node_id,
  attempts: 1,
  passed: entry.passed,
  glue: true,
  ...(!entry.passed && {
    reason:
      rebuildReasonOf(entry.node_id, reasons) ?? failedText(entry.node_id),
  }),
});

/**
 * Build every glue split that is ready, and each split a passing one readies (a child split, then
 * its parent), through the same reverify path `ia invent` uses for glue. Each build is a
 * `LeafOutcome` marked `glue: true`; a failed one carries its reason. Reverify scans the whole
 * workspace, so it runs only when a split is ready to build now and the decomposition is closed
 * (an open one refuses every build). Splits in `skip` are left alone.
 */
export const dispatchGlue = async (
  context: InventionServiceContext,
  request: GlueRequest,
  signal?: AbortSignal,
): Promise<Result<LeafOutcome[], AnalysisError>> => {
  const { workspace } = request;
  if (request.limit < 1) return ok([]);
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const splits = gluedSplits(loaded.value, request);
  const statuses = inventionStatuses(loaded.value);
  if (
    !decompositionClosed(statuses) ||
    !splits.some((id) => statuses.get(id) === "ready_to_build")
  )
    return ok([]);
  // `node_ids` joins after the parse: the schema caps the list at 256, and a tree can hold more splits.
  const base = parseInventionRequest(
    reverifyInventionInputSchema,
    {
      workspace,
      include_unbuilt: true,
      keep_going: true,
      limit: Math.min(request.limit, 500),
    },
    OPERATION,
  );
  if (!base.ok) return base;
  const rebuilt = await reverifyInWorkspace(
    context,
    { ...base.value, node_ids: splits },
    signal,
  );
  if (!rebuilt.ok) return rebuilt;
  const reasons = rebuilt.value.limitations ?? [];
  return ok(
    (rebuilt.value.rebuilt ?? []).map((entry) => glueRow(entry, reasons)),
  );
};

/** How many of the rows are splits the glue step built, passed or failed. */
export const glueCount = (dispatched: readonly LeafOutcome[]): number =>
  dispatched.filter((entry) => entry.glue === true).length;

/**
 * With nothing left to hand the builder, build the ready glue splits; true when one passed (its
 * parent or a dependent leaf may now be ready) so the caller looks again. A split is built at most
 * once per call: one that already has a glue row is left out, like those in `skip`, so a failed
 * split is not run again and does not stop unrelated ones. False without `apply` and after a
 * builder that could not start.
 */
export const glueStep = async (
  context: InventionServiceContext,
  state: {
    readonly request: {
      readonly workspace: string;
      readonly apply: boolean;
      readonly limit: number;
      readonly node_ids?: readonly string[] | undefined;
    };
    readonly dispatched: LeafOutcome[];
    readonly tried: ReadonlySet<string>;
    readonly skip?: ReadonlySet<string> | undefined;
  },
  signal?: AbortSignal,
): Promise<Result<boolean, AnalysisError>> => {
  const { request, dispatched } = state;
  if (!request.apply || dispatched.some(stopsCall)) return ok(false);
  const glued = dispatched.filter((e) => e.glue === true);
  const built = await dispatchGlue(
    context,
    {
      workspace: request.workspace,
      node_ids: request.node_ids,
      limit: request.limit - state.tried.size - glueCount(dispatched),
      skip: new Set([...(state.skip ?? []), ...glued.map((e) => e.node_id)]),
    },
    signal,
  );
  if (!built.ok) return built;
  dispatched.push(...built.value);
  return ok(built.value.some((entry) => entry.passed));
};

/**
 * How to repair a split whose integration test failed. Dispatch runs that test itself, but it
 * does not rebuild a built part whose recorded files changed: reverify does, and until it has,
 * the split waits and a new dispatch call builds nothing for it.
 */
const GLUE_REPAIR =
  "Preview repair_invention on this split to see which leaves the builder could change. Apply it to try the repair, or fix the test or the parts it joins yourself. After editing a recorded file, run reverify_invention to rebuild the changed parts. Then call dispatch_invention again to retry the integration test.";

/**
 * After a failed glue row the next step is that split: fix its integration test or the parts it
 * joins, reverify when a built part's files changed, and dispatch again, since dispatch runs the
 * test itself. The projected `build` guidance would have the caller submit the split's build by
 * hand. Without a failed glue row, `projected`.
 */
export const nextAfterGlueFailure = (
  ledger: InventionLedger,
  dispatched: readonly LeafOutcome[],
  projected: InventionNextAction,
): InventionNextAction => {
  const failed = dispatched.find(
    (entry) => entry.glue === true && !entry.passed,
  );
  if (failed === undefined) return projected;
  const id = failed.node_id;
  const node = Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;
  const opening = failedText(id);
  const reason =
    failed.reason === undefined || failed.reason === opening
      ? ""
      : ` ${failed.reason}`;
  return {
    action: "build",
    node_id: id,
    title: node?.title ?? "",
    goal: node?.goal ?? "",
    guidance: `${opening}${reason}\n${GLUE_REPAIR}`,
  };
};

/** The call's own limitation lines followed by the tree's end-to-end gaps; empty when none. */
export const withGaps = (ledger: InventionLedger, own: readonly string[]) => {
  const lines = [...own, ...endToEndGaps(ledger)];
  return lines.length === 0 ? {} : { limitations: lines };
};
