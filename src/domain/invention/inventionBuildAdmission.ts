import type { Result } from "../result.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import {
  decompositionClosed,
  inventionStatuses,
  isUnintegratedSplit,
  upstreamIdsOf,
} from "./inventionStatus.js";

type Refusal = Result<never, InventionViolation>;

const lookup = (ledger: InventionLedger, id: string) =>
  Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;

const refuseOpenDecomposition = (
  id: string,
  statuses: ReturnType<typeof inventionStatuses>,
): Refusal | null => {
  if (decompositionClosed(statuses)) return null;
  const open = [...statuses.values()].filter(
    (status) =>
      status === "needs_knowledge" ||
      status === "needs_decision" ||
      status === "needs_resolution",
  ).length;
  return violation(
    "decomposition_open",
    id,
    `${open} node(s) still need knowledge, a decision or resolution; finish decomposing before building.`,
  );
};

const refuseWaiting = (
  ledger: InventionLedger,
  node: InventionNode,
  statuses: ReturnType<typeof inventionStatuses>,
): Refusal | null => {
  if (statuses.get(node.node_id) !== "waiting") return null;
  const incomplete = upstreamIdsOf(node).filter(
    (id) => statuses.get(id) !== "complete",
  );
  return violation(
    "upstream_incomplete",
    node.node_id,
    `Upstream nodes ${incomplete.join(", ")} are not complete; build them first, then retry.`,
  );
};

/** Admit a node whose decomposition is closed and whose upstream is complete. */
export const admitBuild = (
  ledger: InventionLedger,
  nodeId: string,
): Result<InventionNode, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const statuses = inventionStatuses(ledger);
  const kind = found.value.decision?.kind;
  const refusal =
    refuseOpenDecomposition(nodeId, statuses) ??
    (kind === "atomic_fact" || kind === "blocked"
      ? violation(
          "not_buildable",
          nodeId,
          `Node ${nodeId} is ${kind}, so it cannot be built; build its siblings or unblock it.`,
        )
      : null) ??
    (isUnintegratedSplit(found.value)
      ? violation(
          "not_buildable",
          nodeId,
          `Split ${nodeId} has no integration tests; it completes when its children do.`,
        )
      : null) ??
    refuseWaiting(ledger, found.value, statuses);
  return refusal ?? found;
};

/** Every node transitively upstream of the node, once each, in first-visit order. */
export const upstreamClosure = (
  ledger: InventionLedger,
  nodeId: string,
): string[] => {
  const seen = new Set<string>([nodeId]);
  const order: string[] = [];
  const visit = (id: string): void => {
    const node = lookup(ledger, id);
    for (const upstreamId of node === undefined ? [] : upstreamIdsOf(node)) {
      if (seen.has(upstreamId)) continue;
      seen.add(upstreamId);
      order.push(upstreamId);
      visit(upstreamId);
    }
  };
  visit(nodeId);
  return order;
};
