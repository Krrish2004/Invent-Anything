import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { INVENTION_STOPPED } from "../../domain/invention/inventionRunOwners.js";
import {
  decompositionClosed,
  inventionStatuses,
} from "../../domain/invention/inventionStatus.js";
import { ok, type Result } from "../../domain/result.js";
import {
  glueCount,
  nextAfterGlueFailure,
  withGaps,
} from "./InventionDispatchGlue.js";
import {
  nextAfterDecisionFault,
  nextAfterStall,
} from "./InventionDispatchNext.js";
import { stopsCall, type LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { referenceLimitationsOf } from "./InventionReferences.js";
import { architectureBuildGate } from "./InventionArchitectureGate.js";
import { messageOf } from "./InventionRunStart.js";
import {
  loadInventionLedger,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

import {
  dispatchLimitationsOf,
  dispatchTotalsOf,
} from "./InventionDispatchSummary.js";

const OPERATION = "dispatch_invention";

/** A dispatch call with `apply` at its end: what it was asked, what it did and what its result carries. */
export interface DispatchEnd {
  /** The workspace, the row limit and the node filter of the request. */
  readonly request: {
    readonly workspace: string;
    readonly limit: number;
    readonly node_ids?: readonly string[] | undefined;
  };
  /** The row of every leaf and glued split, in the order they settled. */
  readonly dispatched: readonly LeafOutcome[];
  /** How many leaves the call handed to the builder. */
  readonly leaves: number;
  /** The splits the caller had the glue step leave alone. */
  readonly skipGlue?: ReadonlySet<string> | undefined;
  /** The `small_loc_used` field of the result, or an empty object. */
  readonly small: Pick<InventionResult, "small_loc_used">;
  readonly notes?: readonly string[];
  readonly stopped?: true;
}

/**
 * The projection with `next` set by what the rows say: after a failed glue row the split to
 * repair, after a decision fault the leaf to decide again. A stall gives the guidance priority.
 */
const withFaultNext = (
  projected: InventionResult,
  ledger: InventionLedger,
  dispatched: readonly LeafOutcome[],
): InventionResult => ({
  ...projected,
  next: nextAfterStall(
    dispatched,
    nextAfterDecisionFault(
      ledger,
      dispatched,
      nextAfterGlueFailure(ledger, dispatched, projected.next),
    ),
  ),
});

/** Why the glue pass gave a ready split no row; both lines of `unbuiltText` say it. */
const CHANGED_PART =
  "a built part under it changed on disk since its build (a recorded file was edited, or a test was added beside it), and dispatch_invention rebuilds no built part.";

/**
 * What the result says of a split the glue pass left alone although the ledger calls it ready.
 * Reverify rebuilds the changed parts and then a split that has a recorded build; one that was
 * never built it leaves alone unless asked, so that split takes a new dispatch call.
 */
const unbuiltText = (node: InventionNode): string =>
  node.build == null
    ? `Split ${node.node_id} was not built: ${CHANGED_PART} Call reverify_invention to rebuild the changed parts, then call dispatch_invention again.`
    : `Split ${node.node_id} was not rebuilt: ${CHANGED_PART} Call reverify_invention, which rebuilds the changed parts and then this split.`;

/**
 * True for a split the glue step builds: its integration is not `none`, and it has a recorded
 * build, integration `tests` or a decided test command. This is the rule of `buildsAsGlue` in
 * InventionDispatchGlue.ts, which exports no list of its candidates. A split with nothing to run
 * is not one: the caller builds it by hand, as the projected guidance says.
 */
const gluable = (node: InventionNode): boolean => {
  const { decision } = node;
  if (decision?.kind !== "split" || decision.integration === "none")
    return false;
  return (
    node.build != null ||
    decision.integration === "tests" ||
    decision.test_command !== undefined
  );
};

/**
 * Each split the glue step builds that the last glue pass gave no row although the ledger calls it
 * ready to build. The glue pass builds through reverify, which compares the recorded files with
 * the workspace: when a built part under the split changed on disk, the split waits there for that
 * part, while dispatch reads the ledger alone and takes the part for complete, so the call would
 * end in silence. None when the pass did not run to its end (a builder that could not start, or no
 * place left under the limit) and while the decomposition is open.
 */
const unbuiltOf = (
  ledger: InventionLedger,
  end: DispatchEnd,
): InventionNode[] => {
  const { request, dispatched } = end;
  const places = request.limit - end.leaves - glueCount(dispatched);
  if (places < 1 || end.stopped === true || dispatched.some(stopsCall))
    return [];
  const statuses = inventionStatuses(ledger);
  if (!decompositionClosed(statuses)) return [];
  const glued = new Set(
    dispatched.filter((e) => e.glue === true).map((e) => e.node_id),
  );
  const only =
    request.node_ids === undefined ? undefined : new Set(request.node_ids);
  return Object.values(ledger.nodes).filter(
    (node) =>
      gluable(node) &&
      statuses.get(node.node_id) === "ready_to_build" &&
      !glued.has(node.node_id) &&
      (only?.has(node.node_id) ?? true) &&
      end.skipGlue?.has(node.node_id) !== true,
  );
};

/**
 * The result with the split's own line as the guidance of `next`, when `next` is to build a split
 * the glue pass left alone. The projected guidance would have the caller submit that build by
 * hand, which is refused while a recorded file of a part under the split differs from its build.
 */
const withUnbuiltNext = (
  result: InventionResult,
  unbuilt: readonly InventionNode[],
): InventionResult => {
  const { next } = result;
  const split = unbuilt.find((node) => node.node_id === next.node_id);
  return next.action === "build" && split !== undefined
    ? { ...result, next: { ...next, guidance: unbuiltText(split) } }
    : result;
};

/** The result of a call that has nothing more to dispatch: the projection, the rows and the limitations. */
const finished = (
  ledger: InventionLedger,
  end: DispatchEnd,
): InventionResult => {
  const { dispatched } = end;
  const unbuilt = unbuiltOf(ledger, end);
  const stepped = withFaultNext(projectInvention(ledger), ledger, dispatched);
  return {
    ...withUnbuiltNext(stepped, unbuilt),
    dispatched: [...dispatched],
    ...dispatchTotalsOf(dispatched),
    ...withGaps(ledger, [
      ...dispatchLimitationsOf(dispatched),
      ...(end.stopped === true ? [INVENTION_STOPPED] : []),
      ...(end.notes ?? []),
      ...unbuilt.map(unbuiltText),
    ]),
    ...end.small,
  };
};

/**
 * The finished result from the ledger as it is stored now. The glue step records every build it
 * runs, a failed one too, so the ledger a call read before that step has an older revision, and a
 * caller that passed it on as `expected_revision` would be refused. A failed read is the error.
 */
export const finishedNow = async (
  store: InventionLedgerStore,
  end: DispatchEnd,
  context?: InventionServiceContext,
): Promise<Result<InventionResult, AnalysisError>> => {
  const { workspace } = end.request;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  return ok({
    ...finished(loaded.value, end),
    ...(context === undefined
      ? {}
      : await referenceLimitationsOf(
          context,
          workspace,
          loaded.value,
          OPERATION,
        )),
  });
};

/**
 * The result of a call without `apply`: a row for each leaf the call would hand the builder, its
 * reason the command that would run, and any architecture blockers and end-to-end gaps as
 * limitations. The rows are potential leaf work. Nothing is built, and no split is listed.
 */
export const previewOf = (
  ledger: InventionLedger,
  leaves: readonly string[],
  command: readonly string[],
  small: Pick<InventionResult, "small_loc_used">,
): InventionResult => {
  const reason = [...command, "<brief>"].join(" ");
  const architecture = architectureBuildGate(ledger, OPERATION);
  return {
    ...projectInvention(ledger),
    dispatched: leaves.map((node_id) => ({
      node_id,
      attempts: 0,
      passed: false,
      reason,
    })),
    ...withGaps(ledger, architecture.ok ? [] : [messageOf(architecture.error)]),
    ...small,
  };
};
