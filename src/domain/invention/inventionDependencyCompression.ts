import type { InventionProposedNode } from "./inventionResults.js";
import {
  childIdsOf,
  isWithinSubtree,
  parentIdOf,
} from "./inventionTreeShape.js";

/**
 * Shortens a leaf's dependency list by naming whole subtrees instead of their
 * leaves. Each maximal subtree whose leaves are all dependencies, and which
 * does not contain the dependent, is replaced by its root id; such a root
 * precedes the dependent in post-order, so the dependency stays legal. Ids
 * keep the order of their first leaf in `dependencyIds`.
 */
export const compressDependencies = (
  dependentId: string,
  dependencyIds: readonly string[],
  proposalNodes: readonly InventionProposedNode[],
): string[] => {
  const wanted = new Set(dependencyIds);
  const splits = new Set(
    proposalNodes.filter((n) => n.kind === "split").map((n) => n.node_id),
  );
  const memo = new Map<string, boolean>();
  const covered = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const whole = splits.has(id)
      ? childIdsOf(id).every(covered)
      : wanted.has(id);
    memo.set(id, whole);
    return whole;
  };
  const usable = (id: string): boolean =>
    covered(id) && !isWithinSubtree(id, dependentId);
  const representative = (leaf: string): string => {
    let best = leaf;
    for (let up = parentIdOf(leaf); up !== null; up = parentIdOf(up))
      if (usable(up)) best = up;
    return best;
  };
  return [...new Set(dependencyIds.map(representative))];
};
