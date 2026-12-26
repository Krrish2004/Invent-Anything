import { ok } from "../result.js";
import type { Result } from "../result.js";
import { INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionDecision, InventionLedger } from "./inventionLedger.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { isWithinSubtree, precedesInPostOrder } from "./inventionTreeShape.js";

type Outcome = Result<InventionLedger, InventionViolation>;

const swapPrefix = (a: string, b: string, id: string): string => {
  if (isWithinSubtree(a, id)) return b + id.slice(a.length);
  if (isWithinSubtree(b, id)) return a + id.slice(b.length);
  return id;
};

const rewriteDecision = (
  decision: InventionDecision | null,
  remap: (id: string) => string,
): InventionDecision | null => {
  if (decision?.kind !== "buildable" && decision?.kind !== "split")
    return decision;
  if (decision.depends_on === undefined) return decision;
  return { ...decision, depends_on: decision.depends_on.map(remap) };
};

const firstOrderBreak = (ledger: InventionLedger): Outcome | null => {
  for (const node of Object.values(ledger.nodes)) {
    const { decision } = node;
    const deps =
      decision?.kind === "buildable" || decision?.kind === "split"
        ? (decision.depends_on ?? [])
        : [];
    const dep = deps.find((id) => !precedesInPostOrder(id, node.node_id));
    if (dep !== undefined)
      return violation(
        "tree_order",
        node.node_id,
        `After the swap, ${node.node_id} would depend on ${dep}, which is not built before it. Swap other nodes, or drop the dependency first.`,
      );
  }
  return null;
};

/** Exchange two disjoint subtrees, keeping every node's knowledge, decision and build; ids and `depends_on` follow. */
export const swapSubtrees = (
  ledger: InventionLedger,
  a: string,
  b: string,
): Outcome => {
  for (const id of [a, b]) {
    const found = findNode(ledger, id);
    if (!found.ok) return found;
  }
  if (
    a === b ||
    a === INVENTION_ROOT_ID ||
    b === INVENTION_ROOT_ID ||
    isWithinSubtree(a, b) ||
    isWithinSubtree(b, a)
  ) {
    return violation(
      "not_swappable",
      a,
      `Nodes ${a} and ${b} cannot be swapped: they must differ, neither may be the root, and neither may contain the other.`,
    );
  }
  const remap = (id: string): string => swapPrefix(a, b, id);
  const swapped: InventionLedger = {
    ...ledger,
    revision: ledger.revision + 1,
    nodes: Object.fromEntries(
      Object.values(ledger.nodes).map((node) => {
        const id = remap(node.node_id);
        return [
          id,
          {
            ...node,
            node_id: id,
            decision: rewriteDecision(node.decision, remap),
          },
        ];
      }),
    ),
  };
  return firstOrderBreak(swapped) ?? ok(swapped);
};
