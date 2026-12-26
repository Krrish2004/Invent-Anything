import { missingResearch } from "./inventionResearch.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { childIdsOf, postOrder } from "./inventionTreeShape.js";

/** Every status a node can derive from the ledger. */
export const INVENTION_NODE_STATUSES = [
  "needs_knowledge",
  "needs_decision",
  "needs_resolution",
  "blocked",
  "waiting",
  "ready_to_build",
  "stale",
  "complete",
] as const;

/** One of {@link INVENTION_NODE_STATUSES}. */
export type InventionNodeStatus = (typeof INVENTION_NODE_STATUSES)[number];

/** Ids the node is built from: its two children, its dependencies, or none. */
export const upstreamIdsOf = (node: InventionNode): readonly string[] => {
  if (node.decision?.kind === "split")
    return [...childIdsOf(node.node_id), ...(node.decision.depends_on ?? [])];
  if (node.decision?.kind === "buildable") return node.decision.depends_on;
  return [];
};

/** The build id when the node's build passed, otherwise null. */
export const passingBuildId = (node: InventionNode): number | null =>
  node.build?.passed === true ? node.build.build_id : null;

const lookupNode = (
  ledger: InventionLedger,
  id: string,
): InventionNode | undefined =>
  Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;

/** True for a split that declared `integration: "none"`: it has no files and completes with its upstream. */
export const isUnintegratedSplit = (node: InventionNode): boolean =>
  node.decision?.kind === "split" && node.decision.integration === "none";

const maxStamp = (stamps: readonly (number | null)[]): number | null => {
  const present = stamps.filter((stamp): stamp is number => stamp !== null);
  return present.length === 0 ? null : Math.max(...present);
};

const childrenOf = (ledger: InventionLedger, node: InventionNode) =>
  childIdsOf(node.node_id).map((id) => lookupNode(ledger, id));

/** The stamp dependents record for this node: its passing `interface_id ?? build_id`, else null. With a ledger, a `"none"` split stamps the max of its children's interface stamps. */
export const interfaceStampOf = (
  node: InventionNode,
  ledger?: InventionLedger,
): number | null => {
  if (ledger !== undefined && isUnintegratedSplit(node))
    return maxStamp(
      childrenOf(ledger, node).map((child) =>
        child === undefined ? null : interfaceStampOf(child, ledger),
      ),
    );
  return node.build?.passed === true
    ? (node.build.interface_id ?? node.build.build_id)
    : null;
};

/** The stamp a parent records for this child: the passing build id, or for a `"none"` split the max of its upstream stamps (null when none has one). */
export const buildStampOf = (
  ledger: InventionLedger,
  node: InventionNode,
): number | null =>
  isUnintegratedSplit(node)
    ? maxStamp(upstreamStampsOf(ledger, node))
    : passingBuildId(node);

/** Stamps of the node's upstream, in {@link upstreamIdsOf} order: build stamps for split children, interface stamps for dependencies. */
export const upstreamStampsOf = (
  ledger: InventionLedger,
  node: InventionNode,
): (number | null)[] => {
  const children =
    node.decision?.kind === "split" ? childIdsOf(node.node_id) : [];
  return upstreamIdsOf(node).map((id, index) => {
    const upstream = lookupNode(ledger, id);
    if (upstream === undefined) return null;
    return index < children.length
      ? buildStampOf(ledger, upstream)
      : interfaceStampOf(upstream, ledger);
  });
};

const isBuiltAgainstCurrentUpstream = (
  ledger: InventionLedger,
  node: InventionNode,
): boolean => {
  const recorded = node.build?.upstream_build_ids;
  if (recorded === undefined || passingBuildId(node) === null) return false;
  const current = upstreamStampsOf(ledger, node);
  return (
    recorded.length === current.length &&
    recorded.every((buildId, index) => buildId === current[index])
  );
};

const statusOfNode = (
  ledger: InventionLedger,
  node: InventionNode,
  known: ReadonlyMap<string, InventionNodeStatus>,
  stale: ReadonlySet<string>,
): InventionNodeStatus => {
  if (node.knowledge === null) return "needs_knowledge";
  if (ledger.architecture_first === true && missingResearch(node) !== undefined)
    return node.decision?.kind === "atomic_fact"
      ? "needs_decision"
      : "needs_knowledge";
  if (node.decision === null) return "needs_decision";
  if (node.decision.kind === "blocked")
    return node.decision.invariant === true ? "blocked" : "needs_resolution";
  if (node.decision.kind === "atomic_fact") return "complete";
  const incomplete = upstreamIdsOf(node).some(
    (id) => known.get(id) !== "complete",
  );
  if (isUnintegratedSplit(node)) return incomplete ? "waiting" : "complete";
  if (stale.has(node.node_id) && passingBuildId(node) !== null) return "stale";
  if (incomplete) return "waiting";
  return isBuiltAgainstCurrentUpstream(ledger, node)
    ? "complete"
    : "ready_to_build";
};

/** Every node's status, computed in one post-order pass; a built node in `stale` is `stale` and its dependents wait. */
export const inventionStatuses = (
  ledger: InventionLedger,
  stale: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, InventionNodeStatus> => {
  const statuses = new Map<string, InventionNodeStatus>();
  for (const id of postOrder(ledger.nodes)) {
    const node = lookupNode(ledger, id);
    if (node !== undefined)
      statuses.set(id, statusOfNode(ledger, node, statuses, stale));
  }
  return statuses;
};

/** True when no node is `needs_knowledge`, `needs_decision` or `needs_resolution`. */
export const decompositionClosed = (
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): boolean =>
  [...statuses.values()].every(
    (status) =>
      status !== "needs_knowledge" &&
      status !== "needs_decision" &&
      status !== "needs_resolution",
  );
