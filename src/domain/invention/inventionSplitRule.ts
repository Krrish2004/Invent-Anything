import { ok } from "../result.js";
import type { Result } from "../result.js";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import {
  childIdsOf,
  depthOf,
  precedesInPostOrder,
} from "./inventionTreeShape.js";

/** Title and goal of one child created by a split. */
export interface InventionChildInput {
  readonly title: string;
  readonly goal: string;
}

/** A request to split a node into two children joined by glue. */
export type InventionSplitInput = {
  readonly kind: "split";
  readonly glue: string;
  readonly depends_on?: readonly string[];
  readonly integration?: "none" | "tests";
  readonly test_command?: readonly string[];
  readonly children: readonly InventionChildInput[];
};

type Outcome = Result<InventionLedger, InventionViolation>;

/** Check that every dependency of a node exists, is distinct and precedes it in post-order. */
export const dependencyViolation = (
  ledger: InventionLedger,
  nodeId: string,
  dependsOn: readonly string[],
): Result<null, InventionViolation> => {
  const seen = new Set<string>();
  for (const dep of dependsOn) {
    const problem = !Object.hasOwn(ledger.nodes, dep)
      ? "does not exist"
      : seen.has(dep)
        ? "is listed twice"
        : !precedesInPostOrder(dep, nodeId)
          ? "does not come before this node in post-order (it is this node, an ancestor or a later node)"
          : null;
    if (problem !== null) {
      return violation(
        "invalid_dependency",
        nodeId,
        `Dependency ${dep} ${problem}. Depend only on distinct existing nodes that are built earlier.`,
      );
    }
    seen.add(dep);
  }
  return ok(null);
};

const normalized = (title: string): string =>
  title.trim().toLowerCase().replace(/\s+/gu, " ");

/** Apply rule 4 to a node that already passed the glue's checks. */
export const splitNode = (
  ledger: InventionLedger,
  node: InventionNode,
  input: InventionSplitInput,
): Outcome => {
  const id = node.node_id;
  const [left, right] = input.children;
  if (
    left === undefined ||
    right === undefined ||
    input.children.length !== 2
  ) {
    return violation(
      "binary_split",
      id,
      `A split needs exactly two children, got ${input.children.length}. Provide two parts, or choose buildable or atomic_fact if the node is not divisible.`,
    );
  }
  const titles = [left.title, right.title].map(normalized);
  if (titles[0] === titles[1] || titles.includes(normalized(node.title))) {
    return violation(
      "trivial_split",
      id,
      "The children must differ from each other and from the parent title. Name two genuinely different parts, or do not split.",
    );
  }
  if (depthOf(id) >= INVENTION_MAX_DEPTH) {
    return violation(
      "depth_limit",
      id,
      `Node ${id} is at the maximum depth ${INVENTION_MAX_DEPTH}. Decide it as buildable, atomic_fact or blocked instead of splitting.`,
    );
  }
  if (Object.keys(ledger.nodes).length + 2 > INVENTION_MAX_NODES) {
    return violation(
      "node_limit",
      id,
      `Splitting would exceed ${INVENTION_MAX_NODES} nodes. Simplify the design or decide this node without splitting.`,
    );
  }
  const dependsOn = input.depends_on ?? [];
  const checked = dependencyViolation(ledger, id, dependsOn);
  if (!checked.ok) return checked;
  const [leftId, rightId] = childIdsOf(id);
  const child = (
    nodeId: string,
    { title, goal }: InventionChildInput,
  ): InventionNode => ({
    node_id: nodeId,
    title,
    goal,
    knowledge: null,
    decision: null,
    build: null,
  });
  const parent = {
    ...node,
    decision: {
      kind: "split" as const,
      glue: input.glue,
      ...(input.integration !== undefined && {
        integration: input.integration,
      }),
      ...(dependsOn.length > 0 && { depends_on: [...dependsOn] }),
      ...(input.test_command !== undefined && {
        test_command: [...input.test_command],
      }),
    },
  };
  return ok(
    reviseLedger(ledger, [parent, child(leftId, left), child(rightId, right)]),
  );
};
