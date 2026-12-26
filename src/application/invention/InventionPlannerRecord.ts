import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { Tally } from "./InventionInventTally.js";

const addOne = (counts: Map<string, number>, model: string): void => {
  counts.set(model, (counts.get(model) ?? 0) + 1);
};

/**
 * One buildable decision: its model (none for an explicit command) and `after`, the number of
 * dispatched rows the tally held when the decision was recorded (unknown when it kept no order).
 */
interface Decider {
  readonly model: string | undefined;
  readonly after: number | undefined;
}

/**
 * Per node, its buildable decisions in the order the planner made them. `plannedAt` is used only
 * when it has one stamp per planned entry: stamps for some entries cannot be matched to them.
 */
const leafDeciders = (
  planned: Tally["planned"],
  plannedAt: readonly number[] | undefined,
): ReadonlyMap<string, readonly Decider[]> => {
  const stamps = plannedAt?.length === planned.length ? plannedAt : undefined;
  const deciders = new Map<string, Decider[]>();
  for (const [index, entry] of planned.entries()) {
    if (entry.decided !== "buildable") continue;
    const earlier = deciders.get(entry.node_id) ?? [];
    const decider = { model: entry.model, after: stamps?.[index] };
    deciders.set(entry.node_id, [...earlier, decider]);
  }
  return deciders;
};

/**
 * The decision a build belongs to. With the order kept: the node's last decision recorded before
 * the dispatched row `at`, or none when an earlier run decided the leaf. Without it: the `nth`
 * build of the node belongs to its `nth` decision, and to its last one past the end.
 */
const deciderOf = (
  deciders: readonly Decider[],
  at: number,
  nth: number,
): Decider | undefined =>
  deciders.some((decider) => decider.after === undefined)
    ? deciders[Math.min(nth, deciders.length - 1)]
    : deciders.findLast((decider) => (decider.after ?? 0) <= at);

/**
 * Decision faults per planner model (v19): each dispatched row with `decision_fault` is charged to
 * the model that decided that leaf. `planned` and `dispatched` are two flat lists, so the order
 * between a decision and a build comes from `plannedAt`, which `recordPlanned` keeps: a build
 * belongs to the node's last buildable decision recorded before it. The order matters because a
 * failed leaf is dispatched again in the same round while other leaves pass, before any replan:
 * each of those faults is the first decider's, not the replanning model's. A tally without
 * `plannedAt` (one made for a tool call) has only the two lists, so there this is the rule: the
 * j-th build of a node belongs to its j-th buildable decision, and to its last one when the node
 * has more builds than decisions. Rows that never started and glue rows count nothing and take no
 * place; a fault on a leaf this run did not decide is charged to no model.
 */
const decisionFaults = (
  planned: Tally["planned"],
  dispatched: Tally["dispatched"],
  plannedAt: readonly number[] | undefined,
): ReadonlyMap<string, number> => {
  const deciders = leafDeciders(planned, plannedAt);
  const builds = new Map<string, number>();
  const faulted = new Map<string, number>();
  for (const [at, row] of dispatched.entries()) {
    if (row.not_started === true || row.glue === true) continue;
    const nth = builds.get(row.node_id) ?? 0;
    builds.set(row.node_id, nth + 1);
    if (row.decision_fault !== true) continue;
    const model = deciderOf(deciders.get(row.node_id) ?? [], at, nth)?.model;
    if (model !== undefined) addOne(faulted, model);
  }
  return faulted;
};

/**
 * This run's planner totals per model: runs and dollars, the nodes its last attempt decided, the
 * leaves among them (nodes decided as buildable) and the builds that failed on its decisions (see
 * `decisionFaults`; `plannedAt` is the tally's order of decisions and builds). A planner that
 * could not start counts nothing; an explicit command has no model and is left out, and so is a
 * model without a spend row.
 */
export const plannerModelCosts = (
  planned: Tally["planned"],
  dispatched: Tally["dispatched"],
  plannedAt?: readonly number[],
): InventionCostHistory["planner_by_model"] => {
  const spends = new Map<string, InventionSpend[]>();
  const decided = new Map<string, number>();
  const leaves = new Map<string, number>();
  for (const entry of planned) {
    if (entry.not_started === true) continue;
    for (const [model, spend] of Object.entries(entry.spend_by_model ?? {}))
      spends.set(model, [...(spends.get(model) ?? []), spend]);
    if (entry.decided === null || entry.model === undefined) continue;
    addOne(decided, entry.model);
    if (entry.decided === "buildable") addOne(leaves, entry.model);
  }
  if (spends.size === 0) return undefined;
  const faulted = decisionFaults(planned, dispatched, plannedAt);
  return Object.fromEntries(
    [...spends].map(([model, list]) => {
      const { usd, runs } = addSpend(...list);
      return [
        model,
        {
          usd,
          runs,
          decided: decided.get(model) ?? 0,
          leaves: leaves.get(model) ?? 0,
          faulted: faulted.get(model) ?? 0,
        },
      ];
    }),
  );
};
