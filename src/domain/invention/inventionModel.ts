import { ok } from "../result.js";
import type { Result } from "../result.js";
import { INVENTION_MAX_NODES, INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import {
  childIdsOf,
  parentIdOf,
  precedesInPostOrder,
} from "./inventionTreeShape.js";
import { violation, type InventionViolation } from "./inventionViolation.js";

export { violation } from "./inventionViolation.js";
export type { InventionViolation } from "./inventionViolation.js";

/** Look a node up by id, or refuse with `unknown_node`. */
export const findNode = (
  ledger: InventionLedger,
  nodeId: string,
): Result<InventionNode, InventionViolation> => {
  const found = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  return found === undefined
    ? violation("unknown_node", nodeId, `Node ${nodeId} does not exist.`)
    : ok(found);
};

/** A new ledger one revision later, with `removed` dropped and `changed` stored. */
export const reviseLedger = (
  ledger: InventionLedger,
  changed: readonly InventionNode[],
  removed: readonly string[] = [],
): InventionLedger => {
  const kept = Object.entries(ledger.nodes).filter(
    ([id]) => !removed.includes(id),
  );
  const replaced = changed.map((node) => [node.node_id, node] as const);
  return {
    ...ledger,
    revision: ledger.revision + 1,
    nodes: Object.fromEntries([...kept, ...replaced]),
  };
};

const laterProblems = (ledger: InventionLedger, id: string): string[] => {
  const has = (key: string): boolean => Object.hasOwn(ledger.nodes, key);
  const node = ledger.nodes[id];
  const decision = node?.decision;
  const found: string[] = [];
  const hasDeps = decision?.kind === "buildable" || decision?.kind === "split";
  for (const dep of hasDeps ? (decision.depends_on ?? []) : []) {
    if (!has(dep)) found.push(`Node ${id} depends on missing node ${dep}.`);
    else if (!precedesInPostOrder(dep, id))
      found.push(`Node ${id} depends on ${dep}, not earlier in post-order.`);
  }
  if ((node?.build?.build_id ?? 0) > ledger.revision)
    found.push(`Node ${id} has a build_id above revision ${ledger.revision}.`);
  return found;
};

const nodeProblems = (ledger: InventionLedger, id: string): string[] => {
  const { nodes } = ledger;
  const has = (key: string): boolean => Object.hasOwn(nodes, key);
  const node = nodes[id];
  const parentId = parentIdOf(id);
  const isSplit = node?.decision?.kind === "split";
  const found: string[] = [];
  if (node?.node_id !== id)
    found.push(`Node ${id} is stored under a wrong key.`);
  if (
    parentId !== null &&
    (!has(parentId) || nodes[parentId]?.decision?.kind !== "split")
  ) {
    found.push(`Node ${id} has parent ${parentId} missing or not split.`);
  }
  for (const child of childIdsOf(id)) {
    if (isSplit && !has(child))
      found.push(`Split node ${id} lacks child ${child}.`);
    if (!isSplit && has(child))
      found.push(`Node ${id} is not split but has child ${child}.`);
  }
  return [...found, ...laterProblems(ledger, id)];
};

/** Structural problems of a schema-valid ledger, each naming its node; empty when sound. */
export const inventionLedgerProblems = (ledger: InventionLedger): string[] => [
  ...(Object.hasOwn(ledger.nodes, INVENTION_ROOT_ID)
    ? []
    : [`Root node ${INVENTION_ROOT_ID} is missing.`]),
  ...(Object.keys(ledger.nodes).length > INVENTION_MAX_NODES
    ? [`Ledger holds more than ${INVENTION_MAX_NODES} nodes.`]
    : []),
  ...Object.keys(ledger.nodes).flatMap((id) => nodeProblems(ledger, id)),
];
