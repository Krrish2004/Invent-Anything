import { z } from "zod";
import type { InventionLedger } from "./inventionLedger.js";
import { nextInventionAction } from "./inventionNextAction.js";
import { inventionPlanMarkdown } from "./inventionPlanMarkdown.js";
import { missingResearch } from "./inventionResearch.js";
import { inventionStatuses } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";

export const inventionArchitectureSchema = z.strictObject({
  ready: z.boolean(),
  next: z.strictObject({
    action: z.string(),
    node_id: z.string(),
    reason: z.string(),
  }),
  markdown: z.string(),
});

const pending = (node_id: string, action: string, reason: string) => ({
  ready: false,
  next: { node_id, action, reason },
});

/** Every branch must be designed before the first implementation is dispatched. */
export const architectureReadiness = (
  ledger: InventionLedger,
  statuses = inventionStatuses(ledger),
) => {
  let blocked;
  for (const id of preOrder(ledger.nodes)) {
    const node = ledger.nodes[id]!;
    const gap = missingResearch(node);
    if (gap !== undefined)
      return pending(
        id,
        node.decision?.kind === "atomic_fact" ? "reopen" : "research",
        gap,
      );
    const decision = node.decision;
    if (decision === null)
      return pending(
        id,
        "decide",
        "Define the interface, approach and acceptance test if grounded. Otherwise split into two smaller responsibilities and describe their integration.",
      );
    if (decision.kind === "blocked")
      blocked ??= pending(
        id,
        "resolve",
        decision.unblock_condition ?? decision.constraint,
      );
  }
  if (blocked !== undefined) return blocked;
  const { action, node_id, guidance } = nextInventionAction(ledger, statuses);
  return {
    ready: true,
    next:
      action === "complete"
        ? {
            action: "verify",
            node_id,
            reason:
              "Verify files, event replay and the original acceptance criteria before reporting completion.",
          }
        : { action, node_id, reason: guidance },
  };
};

/** A revision-specific snapshot for the host to save alongside the project's requirements. */
export const inventionArchitecture = (
  ledger: InventionLedger,
  statuses = inventionStatuses(ledger),
) => {
  const state = architectureReadiness(ledger, statuses);
  return { ...state, markdown: inventionPlanMarkdown(ledger, statuses, state) };
};
