import type { InventionDecision, InventionLedger } from "./inventionLedger.js";
import { isWithinSubtree } from "./inventionTreeShape.js";

/** Maps an id to its place after the children of `nodeId` move one level down. */
export const pushDownId = (nodeId: string, id: string): string => {
  if (id === nodeId || !isWithinSubtree(nodeId, id)) return id;
  const rest = id.slice(nodeId.length + 1);
  return `${nodeId}.1.${rest}`;
};

const rewriteDecision = (
  nodeId: string,
  decision: InventionDecision | null,
): InventionDecision | null => {
  if (decision === null) return null;
  if (decision.kind !== "buildable" && decision.kind !== "split") {
    return decision;
  }
  if (decision.depends_on === undefined) return decision;
  return {
    ...decision,
    depends_on: decision.depends_on.map((id) => pushDownId(nodeId, id)),
  };
};

/** Returns a ledger with both children of `nodeId` and their subtrees pushed to `${nodeId}.1`. */
export const pushDownChildren = (
  ledger: InventionLedger,
  nodeId: string,
): InventionLedger => ({
  ...ledger,
  nodes: Object.fromEntries(
    Object.values(ledger.nodes).map((node) => {
      const id = pushDownId(nodeId, node.node_id);
      const decision = rewriteDecision(nodeId, node.decision);
      const unchanged = id === node.node_id && decision === node.decision;
      return [id, unchanged ? node : { ...node, node_id: id, decision }];
    }),
  ),
});
