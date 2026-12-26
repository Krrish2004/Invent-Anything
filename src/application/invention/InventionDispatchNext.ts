import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionNextAction } from "../../domain/invention/inventionNextAction.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";

/** After a stall, the next step's guidance explains when to repeat the call. */
export const nextAfterStall = (
  dispatched: readonly LeafOutcome[],
  projected: InventionNextAction,
): InventionNextAction => {
  const first = dispatched.find((entry) => entry.stalled !== undefined);
  return first?.stalled === undefined
    ? projected
    : { ...projected, guidance: stalledNote(first.node_id, first.stalled) };
};

/**
 * After a decision fault the leaf's decision is at fault, so building it again would fail the
 * same way: the next step is to reopen it and decide it again. Only the dispatch result says so;
 * `ia invent` replans these leaves itself and reads `dispatched`, not `next`.
 */
export const nextAfterDecisionFault = (
  ledger: InventionLedger,
  dispatched: readonly LeafOutcome[],
  projected: InventionNextAction,
): InventionNextAction => {
  const faulted = dispatched.find((entry) => entry.decision_fault === true);
  if (faulted === undefined) return projected;
  const node = Object.hasOwn(ledger.nodes, faulted.node_id)
    ? ledger.nodes[faulted.node_id]
    : undefined;
  const reason = faulted.reason ?? "the builder refused the decision";
  return {
    action: "decide",
    node_id: faulted.node_id,
    title: node?.title ?? "",
    goal: node?.goal ?? "",
    guidance: `The builder refused node ${faulted.node_id} because its decision is at fault: ${reason} Reopen the leaf (decide kind "reopen") and decide it again so the decision fixes this, instead of building it again.`,
  };
};
