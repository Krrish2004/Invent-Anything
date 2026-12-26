import {
  addToHistory,
  EMPTY_COST_HISTORY,
} from "../../domain/invention/inventionCostHistory.js";
import {
  leafSpends,
  reviewerKind,
  withCriticSpend,
} from "../../domain/invention/inventionLeafReview.js";
import type { RepairResult } from "../../domain/invention/inventionRepairRequests.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { Tally } from "./InventionInventTally.js";
import { notStartedLimitation } from "./InventionRunStart.js";

/** Kept for consumers of the nested workspace fixtures. */
export type NestedTally = Tally;

/** The spend of each nested row, in order: one entry per row, absent where the run had none. */
const nestedSpends = (tally: NestedTally) =>
  (tally.nested ?? []).map((run) => run.spend);

const repairSpends = (tally: Tally) =>
  (tally.repair?.nodes ?? []).map((row) => row.spend);

/** Repair journals its own builder rows. Include them in the history that invent checkpoints
 * without presenting them as another dispatch or writing the rows again. */
export const recordRepair = (tally: Tally, report: RepairResult): void => {
  const previous = tally.repair;
  tally.repair = {
    nodes: [...(previous?.nodes ?? []), ...report.nodes],
    skipped: [...(previous?.skipped ?? []), ...report.skipped],
    stopped: report.stopped,
  };
  const { usd, runs } = addSpend(...report.nodes.map((row) => row.spend));
  if (runs > 0 || usd > 0)
    tally.history = addToHistory(tally.history ?? EMPTY_COST_HISTORY, {
      ...EMPTY_COST_HISTORY,
      builder: { usd, runs },
    });
  if (report.stopped === "cancelled") tally.cancelled = true;
  if (report.stopped === "budget") tally.overBudget = true;
  const stopped = report.nodes.find((node) => node.not_started === true);
  if (stopped !== undefined)
    tally.notStarted = [
      notStartedLimitation("builder", stopped.node_id, stopped.reason),
    ];
};

/** All local runs including reviews, plus each child's inclusive spend exactly once. */
export const spentSoFar = (tally: NestedTally): InventionSpend =>
  addSpend(
    ...tally.planned.map((entry) => entry.spend),
    ...tally.dispatched.flatMap(leafSpends),
    ...repairSpends(tally),
    ...nestedSpends(tally),
  );

/** Omit the optional kinds when the run has no reviews or nested rows. */
export const spendByKind = (
  tally: NestedTally,
): {
  readonly planner: InventionSpend;
  readonly builder: InventionSpend;
  readonly reviewer?: InventionSpend;
  readonly nested?: InventionSpend;
} => {
  const nested = nestedSpends(tally);
  return {
    planner: addSpend(...tally.planned.map((entry) => entry.spend)),
    builder: addSpend(
      ...tally.dispatched.map((entry) => entry.spend),
      ...repairSpends(tally),
    ),
    ...reviewerKind(tally.dispatched),
    ...(nested.length > 0 && { nested: addSpend(...nested) }),
  };
};

/** Preserve omission for a free call, including a pin-only round with no spend. */
export const reportedSpend = (tally: Tally, critic?: InventionSpend) => {
  const costed =
    tally.repair?.nodes.some((row) => row.spend !== undefined) ||
    tally.planned.some((row) => row.spend !== undefined) ||
    tally.dispatched.some(
      (row) => row.spend !== undefined || row.review?.spend !== undefined,
    ) ||
    tally.nested?.some((row) => row.spend !== undefined);
  return withCriticSpend(
    costed === true && {
      spend: spentSoFar(tally),
      spend_by_kind: spendByKind(tally),
    },
    critic,
  );
};
