import { z } from "zod";
import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  builtLeafDecision,
  leafPaths,
  plainPath,
  refuseOwnedElsewhere,
  refuseUnrunnable,
  unlisted,
} from "./inventionAmendLeaf.js";
import * as L from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { findNode, reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";
import { childIdsOf, depthOf } from "./inventionTreeShape.js";

const [, , { shape: unit }] = L.inventionDecisionSchema.options;

/** One child of a split in place: a whole buildable decision and the paths it takes. */
const child = z.strictObject({
  title: L.inventionText(200).describe("Short title of this child leaf."),
  goal: L.inventionText(4000).describe("What this child must achieve."),
  interface: unit.interface.describe("Its exported names and signatures."),
  approach: unit.approach.describe("How it works internally."),
  test_plan: unit.test_plan.describe("Cases its tests must cover."),
  estimated_loc: unit.estimated_loc.describe(
    `Its non-blank lines, 1 to ${L.INVENTION_NODE_LOC_LIMIT}.`,
  ),
  files: z
    .array(L.inventionText(1024))
    .min(1)
    .max(L.INVENTION_MAX_LEAF_FILES)
    .describe(
      "Workspace-relative paths this child takes: paths of the leaf, and new ones that no other node owns.",
    ),
  test_command: inventionTestCommandSchema
    .exactOptional()
    .describe("Its own test command: the executable first, no shell."),
  uses_first: z
    .boolean()
    .default(false)
    .describe(
      "True when the second child uses the first: it then depends on it.",
    ),
});

/** The `split_in_place` decision of a decide request: a leaf that outgrew the limit becomes a split whose two children take its files, and its id stays valid in every `depends_on`. */
export const splitInPlaceSchema = z.strictObject({
  kind: z.literal("split_in_place"),
  reason: L.inventionText(2000).describe(
    "Why the leaf is split; it is logged with the event.",
  ),
  glue: L.inventionText(4000).describe(
    "How the two children join into this node.",
  ),
  children: z
    .array(child)
    .length(2)
    .describe(
      "Exactly two children; together they take every path of the leaf.",
    ),
});

/** The parsed `split_in_place` decision. */
export type InventionSplitInPlaceInput = z.output<typeof splitInPlaceSchema>;

type Child = InventionSplitInPlaceInput["children"][number];

const MOVE = "split in place";

// Same normalization as Split rule (not exported there).
const normalized = (title: string): string =>
  title.trim().toLowerCase().replace(/\s+/gu, " ");

/** Refuse a path given to both children, then a path of the leaf given to neither. */
const filesRefusal = (
  node: InventionNode,
  left: Child,
  right: Child,
): Result<null, InventionViolation> => {
  const second = new Set(right.files.map(plainPath));
  const twice = left.files.find((path) => second.has(plainPath(path)));
  if (twice !== undefined)
    return violation(
      "file_owned_elsewhere",
      node.node_id,
      `Path ${twice} is given to both children.`,
    );
  const [lost] = unlisted([...left.files, ...right.files], leafPaths(node));
  return lost === undefined
    ? ok(null)
    : violation(
        "files_required",
        node.node_id,
        `Path ${lost} of node ${node.node_id} goes to neither child.`,
      );
};

/** A new child of the split: a buildable leaf with the parent's knowledge and no build. */
const childNode = (
  parent: InventionNode,
  nodeId: string,
  part: Child,
  dependsOn: readonly string[],
): InventionNode => ({
  node_id: nodeId,
  title: part.title,
  goal: part.goal,
  knowledge: parent.knowledge,
  decision: {
    kind: "buildable",
    interface: part.interface,
    approach: part.approach,
    test_plan: part.test_plan,
    estimated_loc: part.estimated_loc,
    depends_on: [...dependsOn],
    files: unlisted([], part.files),
    ...(part.test_command !== undefined && {
      test_command: [...part.test_command],
    }),
  },
  build: null,
});

/**
 * Turn a leaf that IA builds into a split whose two new children take its files. The node keeps its
 * id, title, goal and knowledge, becomes a split with integration `none` and loses its build. The
 * children `<id>.1` and `<id>.2` are buildable leaves without a build that keep the leaf's
 * dependencies, and the second depends on the first when it says `uses_first`. Every node that
 * lists the id in `depends_on` stays as it is: a node may depend on a split. One revision. No check
 * of a new decision runs here (see {@link splitInPlaceGuard}): event replay applies this too.
 */
export const splitLeafInPlace = (
  ledger: InventionLedger,
  node: InventionNode,
  input: InventionSplitInPlaceInput,
): Result<InventionLedger, InventionViolation> => {
  const id = node.node_id;
  const leaf = builtLeafDecision(node, MOVE);
  if (!leaf.ok) return leaf;
  const [left, right] = input.children;
  if (left === undefined || right === undefined || input.children.length !== 2)
    return violation(
      "binary_split",
      id,
      `A split in place needs exactly two children, got ${input.children.length}.`,
    );
  const titles = [left.title, right.title].map(normalized);
  if (titles[0] === titles[1] || titles.includes(normalized(node.title)))
    return violation(
      "trivial_split",
      id,
      "The children must differ from each other and from the parent title. Name two genuinely different parts, or do not split.",
    );
  if (depthOf(id) >= L.INVENTION_MAX_DEPTH)
    return violation(
      "depth_limit",
      id,
      `Node ${id} is at the maximum depth ${L.INVENTION_MAX_DEPTH}, so it cannot be split in place. Amend it, or move part of its work to another leaf.`,
    );
  if (Object.keys(ledger.nodes).length + 2 > L.INVENTION_MAX_NODES)
    return violation(
      "node_limit",
      id,
      `Splitting in place would exceed ${L.INVENTION_MAX_NODES} nodes. Simplify the design first.`,
    );
  const files = filesRefusal(node, left, right);
  if (!files.ok) return files;
  const [leftId, rightId] = childIdsOf(id);
  const dependsOn = leaf.value.depends_on;
  const second = right.uses_first ? [...dependsOn, leftId] : dependsOn;
  return ok(
    reviseLedger(ledger, [
      {
        ...node,
        decision: { kind: "split", glue: input.glue, integration: "none" },
        build: null,
      },
      childNode(node, leftId, left, dependsOn),
      childNode(node, rightId, right, second),
    ]),
  );
};

/**
 * The checks of a NEW split in place, run where a new decision arrives and never in replay (the
 * shape of `newDecisionGuard`): a path the leaf does not have yet may belong to no other node, and
 * a child's test command must be one that can be spawned.
 */
export const splitInPlaceGuard =
  (nodeId: string, input: InventionSplitInPlaceInput) =>
  (ledger: InventionLedger): Result<null, InventionViolation> => {
    const found = findNode(ledger, nodeId);
    const leaf = found.ok ? builtLeafDecision(found.value, MOVE) : found;
    // A node that is missing or cannot be split in place passes: the decision itself refuses it.
    if (!found.ok || !leaf.ok) return ok(null);
    const given = input.children.flatMap((part) => part.files);
    const added = unlisted(leafPaths(found.value), given);
    const owned = refuseOwnedElsewhere(ledger, nodeId, added);
    if (!owned.ok) return owned;
    for (const part of input.children) {
      const runnable = refuseUnrunnable(nodeId, part.test_command);
      if (!runnable.ok) return runnable;
    }
    return ok(null);
  };
