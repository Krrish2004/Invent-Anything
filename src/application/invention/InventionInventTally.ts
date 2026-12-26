import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import { heldLeafNotes } from "../../domain/invention/inventionRunOwners.js";
import {
  historyMean,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import type { SmallDepth } from "../../domain/invention/inventionSmallDepth.js";
import type { NestedRun } from "../../domain/invention/inventionNestedRuns.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import { notStartedLimitation } from "./InventionRunStart.js";
import { stopsCall } from "./InventionDispatchTypes.js";
import type { Replans } from "./InventionInventReplan.js";
import { modelEstimate } from "./InventionPlannerEstimate.js";
import { spendByKind, spentSoFar } from "./InventionInventSpend.js";

export { spendByKind, spentSoFar };

type Planned = NonNullable<InventionResult["planned"]>;
type Dispatched = NonNullable<InventionResult["dispatched"]>;

/** What the rounds did, the last refusal or failure per node still stuck, and the replans. */
export interface Tally {
  planned: Planned;
  dispatched: Dispatched;
  nested?: NestedRun[];
  held?: InventionClaim[];
  projectLeft?: number | null;
  journalIssues?: Set<string>;
  repair?: NonNullable<InventionResult["repair"]>;
  refusals: Map<string, string>;
  replans: Replans;
  cancelled: boolean;
  /** The reasons a gate, a failed start or a stalled run stopped work. */
  notStarted?: string[];
  /** The claude budget in US dollars, when the request set one. */
  maxUsd?: number;
  /** Set once the spend reached the budget and IA stopped. */
  overBudget?: boolean;
  /** The estimated cost of the next run when that estimate, not the spend alone, stopped IA. */
  stopEstimate?: number;
  /** The depth the planner's small model started at, from the plan calls. */
  smallDepth?: SmallDepth;
  /** The model a planner run is priced at, once a round knows it; `budgetBlocked` prices by it. */
  plannerModel?: string;
  /** History at the start plus any repair costs already recorded outside the round journal. */
  history?: InventionCostHistory;
  /** Why the history file was unusable, reported once in the limitations. */
  historyProblem?: string;
  /** Per planned entry, how many dispatched rows the tally held then: it orders decisions and builds. */
  plannedAt?: number[];
}

/** Which kind of claude run a cost estimate is for. */
export type RunKind = "planner" | "builder";

/** Prefer model costs, then the current run's mean, then the remembered mean. */
export const estimateOf = (
  tally: Tally,
  kind: RunKind,
  model?: string,
): number | undefined => {
  const forModel =
    model === undefined ? undefined : modelEstimate(tally, kind, model);
  if (forModel !== undefined) return forModel;
  const entries = kind === "planner" ? tally.planned : tally.dispatched;
  const spend = addSpend(...entries.map((entry) => entry.spend));
  return spend.runs === 0
    ? historyMean(tally.history, kind)
    : spend.usd / spend.runs;
};

/** The dollars left under `max_usd` and the estimated cost of one run of this kind, for a plan or dispatch call. */
export const remainingBudget = (
  tally: Tally,
  kind: RunKind,
  model?: string,
): { readonly budgetUsd?: number; readonly estimateUsd?: number } => {
  if (tally.maxUsd === undefined && tally.projectLeft == null) return {};
  const estimate = estimateOf(tally, kind, model);
  return {
    ...(tally.maxUsd !== undefined && {
      budgetUsd: tally.maxUsd - spentSoFar(tally).usd,
    }),
    ...(estimate !== undefined && { estimateUsd: estimate }),
  };
};

/** True (and remembered) when the spend reached the budget: no further claude run may start. */
export const budgetReached = (tally: Tally): boolean => {
  if (tally.maxUsd !== undefined && spentSoFar(tally).usd >= tally.maxUsd)
    tally.overBudget = true;
  return tally.overBudget === true;
};

/** Which kinds of run still have work: nodes to plan, leaves to build. */
export interface PendingWork {
  readonly planner: boolean;
  readonly builder: boolean;
}

/** The work a projected invention still has, for `budgetBlocked`: a round with no progress may have been held back by the budget. */
export const pendingOf = (projected: InventionResult): PendingWork => ({
  planner:
    projected.progress.needs_knowledge + projected.progress.needs_decision > 0,
  builder: projected.ready_to_build.length > 0,
});

/**
 * After a round that made no progress: true (and remembered) when every kind of run that still
 * has work would, at its estimated cost, take the spend past the budget, so the budget is what
 * stopped IA. A kind with nothing to do does not count, however cheap it is.
 */
export const budgetBlocked = (tally: Tally, pending: PendingWork): boolean => {
  if (tally.maxUsd === undefined || tally.overBudget === true)
    return tally.overBudget === true;
  const kinds = (["planner", "builder"] as const).filter(
    (kind) => pending[kind],
  );
  const estimates = kinds.flatMap((kind) => {
    const model = kind === "planner" ? tally.plannerModel : undefined;
    const estimate = estimateOf(tally, kind, model);
    return estimate === undefined ? [] : [estimate];
  });
  // A pending kind with no estimate yet could still run, so the budget is not what stopped IA.
  if (estimates.length < kinds.length) return false;
  if (estimates.length === 0) return false;
  const cheapest = Math.min(...estimates);
  if (spentSoFar(tally).usd + cheapest <= tally.maxUsd) return false;
  tally.overBudget = true;
  tally.stopEstimate = cheapest;
  return true;
};

const dollars = (usd: number): string => `$${usd.toFixed(2)}`;

const budgetText = (tally: Tally): string => {
  const spent = dollars(spentSoFar(tally).usd);
  const budget = dollars(tally.maxUsd ?? 0);
  return tally.stopEstimate === undefined
    ? `The claude spend reached ${spent} of the ${budget} budget, so IA stopped.`
    : `The next claude run would cost about ${dollars(tally.stopEstimate)}, and the spend is ${spent} of the ${budget} budget, so IA stopped.`;
};

export const note = (
  refusals: Map<string, string>,
  id: string,
  text?: string,
) => (text === undefined ? refusals.delete(id) : refusals.set(id, text));

const noteNotStarted = (
  tally: Tally,
  who: "planner" | "builder",
  entry: Planned[number] | Dispatched[number],
): void => {
  tally.notStarted = [
    ...(tally.notStarted ?? []),
    entry.stalled === undefined
      ? notStartedLimitation(who, entry.node_id, entry.reason)
      : stalledNote(entry.node_id, entry.stalled),
  ];
};

export const recordPlanned = (tally: Tally, entries: Planned): number => {
  for (const entry of entries) {
    if (stopsCall(entry)) {
      noteNotStarted(tally, "planner", entry);
      continue;
    }
    note(
      tally.refusals,
      entry.node_id,
      entry.decided === null
        ? `planner refused after ${entry.attempts} attempt(s): ${entry.reason ?? "no reason given"}`
        : undefined,
    );
  }
  // The stamp says which builds came before these decisions; see `plannerModelCosts`.
  const at = tally.dispatched.length;
  tally.plannedAt = [...(tally.plannedAt ?? []), ...entries.map(() => at)];
  tally.planned.push(...entries);
  return entries.filter((entry) => entry.decided !== null).length;
};

const replanned = (tally: Tally, id: string): string => {
  const count = tally.replans.counts.get(id) ?? 0;
  return count === 0 ? "" : ` (after ${count} replan(s))`;
};

export const recordDispatched = (tally: Tally, entries: Dispatched): number => {
  for (const entry of entries) {
    if (stopsCall(entry)) {
      noteNotStarted(tally, "builder", entry);
      continue;
    }
    note(
      tally.refusals,
      entry.node_id,
      entry.passed
        ? undefined
        : `build failed after ${entry.attempts} attempt(s)${replanned(tally, entry.node_id)}: ${entry.reason ?? "no reason given"}`,
    );
  }
  tally.dispatched.push(...entries);
  return entries.filter((entry) => entry.passed).length;
};

/** Every file IA removed after failed attempts, sorted; nothing when none was removed. */
export const removedOf = (
  dispatched: Tally["dispatched"],
  swept: readonly string[] = [],
) => {
  const removed = [
    ...new Set([...dispatched.flatMap((d) => d.removed ?? []), ...swept]),
  ];
  return removed.length === 0 ? {} : { removed: removed.sort() };
};

/** Journal failures are reported even for a completed tree. */
export const limitationsOf = (
  tally: Tally,
  end: {
    readonly phase: string;
    readonly rounds: number;
    readonly stuck: boolean;
    readonly ready: readonly string[];
  },
): string[] => {
  const { phase, rounds, stuck, ready } = end;
  if (phase === "complete" || tally.journalIssues?.size) return [];
  const held = new Set(tally.held?.map((claim) => claim.node_id));
  const named = [
    ...heldLeafNotes(tally.held ?? [], ready),
    ...[...tally.refusals].map(([id, why]) => `Node ${id}: ${why}`),
    ...ready
      .filter(
        (id) =>
          !held.has(id) &&
          tally.notStarted === undefined &&
          !tally.refusals.has(id),
      )
      .map(
        (id) =>
          `Node ${id}: ready to build, but neither dispatch nor reverify could build it (no planned files or no tests); give it a test_command or reopen it.`,
      ),
  ];
  if (tally.notStarted !== undefined) return [...tally.notStarted, ...named];
  const cause =
    tally.overBudget === true
      ? budgetText(tally)
      : tally.cancelled
        ? "The run was cancelled before the invention was complete."
        : stuck
          ? "A round made no progress, so IA stopped."
          : `The ${rounds} round(s) ran out before the invention was complete.`;
  return [cause, ...named];
};
