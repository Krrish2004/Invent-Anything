import {
  childTestsOnlyGaps,
  END_TO_END_FILE,
  isDiffArgument,
} from "./inventionChildTestsOnly.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { childIdsOf, depthOf, isWithinSubtree } from "./inventionTreeShape.js";

/** Splits at this depth or shallower are checked: the root and its two children. */
const MAX_DEPTH = 1;

const dependsOnOf = (node: InventionNode): readonly string[] => {
  const decision = node.decision;
  return decision?.kind === "buildable" || decision?.kind === "split"
    ? (decision.depends_on ?? [])
    : [];
};

const runsDiff = (node: InventionNode): boolean => {
  const decision = node.decision;
  return (
    decision?.kind === "split" &&
    decision.integration === "tests" &&
    (decision.test_command ?? []).some(isDiffArgument)
  );
};

/** True when the split or an ancestor split with integration tests runs `invention-diff`. */
const coveredByDiff = (ledger: InventionLedger, id: string): boolean => {
  for (
    let at = id;
    at !== "";
    at = at.slice(0, Math.max(at.lastIndexOf("."), 0))
  ) {
    const found = ledger.nodes[at];
    if (found !== undefined && runsDiff(found)) return true;
  }
  return false;
};

/** True when a leaf plans its own end-to-end test: an end-to-end test file ({@link END_TO_END_FILE}), or a test command running `invention-diff`. */
const testsEndToEnd = (node: InventionNode): boolean => {
  const decision = node.decision;
  if (decision?.kind !== "buildable") return false;
  return (
    (decision.files ?? []).some((file) => END_TO_END_FILE.test(file)) ||
    (decision.test_command ?? []).some(isDiffArgument)
  );
};

/**
 * True when some node under `second` depends on a node under `first` (the parts run in sequence)
 * and none of those dependent nodes plans its own end-to-end test.
 */
const runsInSequenceUntested = (
  nodes: readonly InventionNode[],
  first: string,
  second: string,
): boolean => {
  const dependents = nodes.filter(
    (other) =>
      isWithinSubtree(second, other.node_id) &&
      dependsOnOf(other).some((dep) => isWithinSubtree(first, dep)),
  );
  return dependents.length > 0 && !dependents.some(testsEndToEnd);
};

/**
 * Splits near the root whose second part runs on top of the first (it depends on it) but that have
 * no end-to-end test: `integration` "none" or unset, no ancestor running `invention-diff`, and no
 * dependent leaf planning an end-to-end test file of its own. Each part can pass its own tests while the
 * whole is wrong, so these are reported for the orchestrator to fix with the `integration` decide
 * kind. Split children are only known once their own decisions name their dependencies, which is
 * why this is a report on the tree, not a check when the split is decided. The lines of
 * `childTestsOnlyGaps` are appended after these: the splits, at any depth, whose integration test
 * only reruns the own tests of the leaves under them.
 */
export const endToEndGaps = (ledger: InventionLedger): string[] => {
  const nodes = Object.values(ledger.nodes);
  const gaps: string[] = [];
  for (const node of nodes) {
    const decision = node.decision;
    if (decision?.kind !== "split" || depthOf(node.node_id) > MAX_DEPTH)
      continue;
    if ((decision.integration ?? "none") !== "none") continue;
    if (coveredByDiff(ledger, node.node_id)) continue;
    const [first, second] = childIdsOf(node.node_id);
    if (!runsInSequenceUntested(nodes, first, second)) continue;
    const titleOf = (id: string) => ledger.nodes[id]?.title ?? id;
    gaps.push(
      `Split ${node.node_id} ("${node.title}") runs ${titleOf(second)} on top of ${titleOf(first)}, but nothing tests the two together; set its integration to "tests" (decide kind "integration") and give it an end-to-end test, ideally ia invention-diff against a reference.`,
    );
  }
  return [...gaps, ...childTestsOnlyGaps(ledger)];
};
