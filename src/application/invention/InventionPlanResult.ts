import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { stalledNotes } from "../../domain/invention/inventionRunFault.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { endToEndGaps } from "../../domain/invention/inventionEndToEnd.js";
import { notStartedLimitation } from "./InventionRunStart.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import type { PlannedNode } from "./InventionPlanNode.js";

/** The spend of the planned nodes, when any of them spent. */
const spendOf = (planned: readonly PlannedNode[]) =>
  planned.some((p) => p.spend !== undefined)
    ? { spend: addSpend(...planned.map((p) => p.spend)) }
    : {};

/** Return the current tree with planner spend, recovery guidance and limitations. */
export const finishedPlan = (
  planned: readonly PlannedNode[],
  ledger: InventionLedger,
  notes: readonly string[],
): InventionResult => {
  const result = projectInvention(ledger);
  const stalls = stalledNotes(planned);
  const [guidance] = stalls;
  const limitations = [
    ...planned
      .filter((p) => p.not_started === true)
      .map((p) => notStartedLimitation("planner", p.node_id, p.reason)),
    ...stalls,
    ...endToEndGaps(ledger),
    ...notes,
  ];
  return {
    ...result,
    ...(guidance !== undefined && { next: { ...result.next, guidance } }),
    planned: [...planned],
    ...spendOf(planned),
    ...(limitations.length > 0 && { limitations }),
  };
};

/** The result of a plan call without `apply`: the nodes it would plan and the command it would run. */
export const previewPlan = (
  ledger: InventionLedger,
  nodeIds: readonly string[],
  command: readonly string[],
) => ({
  ...projectInvention(ledger),
  planned: nodeIds.map((node_id) => ({
    node_id,
    attempts: 0,
    decided: null,
    reason: [...command, "<brief>"].join(" "),
  })),
});
