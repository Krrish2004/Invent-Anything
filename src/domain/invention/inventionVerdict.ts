import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import type { InventionVerdict } from "./inventionResults.js";
import {
  decompositionClosed,
  type InventionNodeStatus,
} from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";

export type { InventionVerdict } from "./inventionResults.js";

const nodesInPreOrder = (ledger: InventionLedger): InventionNode[] =>
  preOrder(ledger.nodes).flatMap((id) =>
    Object.hasOwn(ledger.nodes, id) ? [ledger.nodes[id] as InventionNode] : [],
  );

const constraintOf = (node: InventionNode): string[] =>
  node.decision?.kind === "blocked" && node.decision.invariant === true
    ? [`${node.node_id} ${node.title}: ${node.decision.constraint}`]
    : [];

const remainingLoc = (
  nodes: readonly InventionNode[],
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): number =>
  nodes.reduce(
    (sum, node) =>
      node.decision?.kind === "buildable" &&
      statuses.get(node.node_id) !== "complete"
        ? sum + node.decision.estimated_loc
        : sum,
    0,
  );

/** The root verdict derived from the ledger and its node statuses. */
export const inventionVerdict = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): InventionVerdict => {
  const nodes = nodesInPreOrder(ledger);
  const constraints = nodes.flatMap(constraintOf);
  const kind = ((): InventionVerdict["kind"] => {
    if (statuses.get("1") === "complete") return "complete";
    if (!decompositionClosed(statuses)) return "open";
    return constraints.length > 0 ? "bounded" : "buildable_now";
  })();
  return {
    kind,
    constraints,
    remaining_estimated_loc: remainingLoc(nodes, statuses),
  };
};
