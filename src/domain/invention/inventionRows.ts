import { ok } from "../result.js";
import type { Result } from "../result.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { findNode } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import type { InventionResult, InventionRow } from "./inventionResults.js";
import { upstreamIdsOf } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { parentIdOf, preOrder } from "./inventionTreeShape.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;
type Detail = NonNullable<InventionResult["detail"]>;

const rowOf = (node: InventionNode, statuses: Statuses): InventionRow => ({
  node_id: node.node_id,
  title: node.title,
  kind: node.decision?.kind ?? "undecided",
  // Sound ledgers always have a status for every node.
  status: statuses.get(node.node_id) ?? "needs_knowledge",
  loc: node.build?.loc ?? null,
});

const nodeAt = (
  ledger: InventionLedger,
  id: string,
): InventionNode | undefined =>
  Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;

const parentGlueOf = (
  ledger: InventionLedger,
  nodeId: string,
): string | null => {
  const parentId = parentIdOf(nodeId);
  const decision =
    parentId === null ? undefined : nodeAt(ledger, parentId)?.decision;
  return decision?.kind === "split" ? decision.glue : null;
};

/** The row for one node, which must exist in the ledger. */
export const inventionRow = (
  ledger: InventionLedger,
  statuses: Statuses,
  nodeId: string,
): InventionRow => {
  const node = nodeAt(ledger, nodeId);
  if (node === undefined) throw new Error(`Node ${nodeId} does not exist.`);
  return rowOf(node, statuses);
};

/** Rows for the node `rootId` and everything below it, in pre-order. */
export const inventionRows = (
  ledger: InventionLedger,
  statuses: Statuses,
  rootId = "1",
): InventionRow[] =>
  preOrder(ledger.nodes, rootId).flatMap((id) => {
    const node = nodeAt(ledger, id);
    return node === undefined ? [] : [rowOf(node, statuses)];
  });

/** A node, its parent's split glue and one row per upstream node. */
export const inventionDetail = (
  ledger: InventionLedger,
  statuses: Statuses,
  nodeId: string,
): Result<Detail, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const upstream = upstreamIdsOf(found.value).flatMap((id) => {
    const node = nodeAt(ledger, id);
    return node === undefined ? [] : [rowOf(node, statuses)];
  });
  return ok({
    node: found.value,
    parent_glue: parentGlueOf(ledger, nodeId),
    upstream,
  });
};
