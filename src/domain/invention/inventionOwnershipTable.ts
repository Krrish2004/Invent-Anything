import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { asNestedSource } from "./inventionNested.js";
import { nestedFolder } from "./inventionNestedSource.js";
import {
  isWithinSubtree,
  postOrder,
  precedesInPostOrder,
} from "./inventionTreeShape.js";

/** Most earlier leaves one planner brief lists. */
export const OWNERSHIP_ROWS = 24;
/** Most paths one row names; the rest are counted. */
const PATHS = 6;
/** Longest text of one row's paths and of its interface, so a section has a known largest size. */
const OWNED_CHARS = 400;
const INTERFACE_CHARS = 160;

const USE =
  "Use a file of a listed leaf only with that leaf's id in depends_on, and never plan a file that a listed leaf owns.";
const SPLIT =
  "When you split, write in each child's goal the files and signatures its sibling may rely on, because later planners see only what decisions say.";

/** Words too common to tell two leaves apart: English function words and the folders most paths have. */
const NOISE_WORDS =
  "all and any are but can each for from has have into its may must not one that the then this use used uses when which will with src test tests";
const NOISE = new Set(NOISE_WORDS.split(" "));

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

interface Leaf {
  /** Index in post-order: a higher one is nearer to the planned node. */
  readonly at: number;
  readonly node: InventionNode;
  readonly decision: Buildable;
}

/** Buildable leaves strictly before `nodeId` in post-order and outside its own subtree, in post-order. */
const leavesBefore = (ledger: InventionLedger, nodeId: string): Leaf[] =>
  postOrder(ledger.nodes).flatMap((id, at): Leaf[] => {
    const node = ledger.nodes[id];
    const decision = node?.decision;
    if (node === undefined || decision?.kind !== "buildable") return [];
    return precedesInPostOrder(id, nodeId) && !isWithinSubtree(nodeId, id)
      ? [{ at, node, decision }]
      : [];
  });

/** The files a leaf owns: what its build recorded (not its tests), else what its decision plans. */
const pathsOf = ({ node, decision }: Leaf): readonly string[] => {
  const built = (node.build?.files ?? []).map((file) => file.path);
  return built.length > 0 ? built : (decision.files ?? []);
};

const sourceLabel = (source: { readonly kind: string }): string => {
  const nested = asNestedSource(source);
  return nested === undefined
    ? `existing ${source.kind}`
    : `nested invention in ${nestedFolder(nested.path)}/`;
};

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The first `count` paths, then the count of the ones not named. */
const listed = (paths: readonly string[], count: number): string => {
  const shown = paths.slice(0, count).join(", ");
  return paths.length > count
    ? `${shown}, +${paths.length - count} more`
    : shown;
};

/**
 * What a leaf owns. It names as many whole paths, at most {@link PATHS}, as fit in
 * {@link OWNED_CHARS} together with the count of the rest, so a row never ends in half a file name.
 * Only a first path longer than the limit is left for the row to cut.
 */
const ownedOf = (leaf: Leaf): string => {
  const paths = pathsOf(leaf);
  const { existing } = leaf.decision;
  if (paths.length === 0)
    return existing === undefined
      ? "no files planned"
      : sourceLabel(existing.source);
  const most = Math.min(paths.length, PATHS);
  const counts = Array.from({ length: most }, (_, index) => most - index);
  const count =
    counts.find((n) => oneLine(listed(paths, n)).length <= OWNED_CHARS) ?? 1;
  return listed(paths, count);
};

const cut = (text: string, limit: number): string =>
  text.length > limit ? `${text.slice(0, limit - 3)}...` : text;

const firstLine = (text: string): string =>
  text.split("\n").find((line) => /\S/u.test(line)) ?? "";

const rowOf = (leaf: Leaf): string => {
  const { node, decision } = leaf;
  const owned = cut(oneLine(ownedOf(leaf)), OWNED_CHARS);
  const face = cut(oneLine(firstLine(decision.interface)), INTERFACE_CHARS);
  return `- ${node.node_id} ${oneLine(node.title)}: ${owned} | ${face}`;
};

/** Distinct lower-case words of three or more letters or digits, without the noise words; camelCase names are split first. */
const wordsOf = (text: string): Set<string> =>
  new Set(
    text
      .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter((word) => word.length >= 3 && !NOISE.has(word)),
  );

const sharedWords = (words: ReadonlySet<string>, leaf: Leaf): number => {
  const { node, decision } = leaf;
  const theirs = wordsOf(
    [node.title, decision.interface, ...pathsOf(leaf)].join(" "),
  );
  return [...words].filter((word) => theirs.has(word)).length;
};

/**
 * At most {@link OWNERSHIP_ROWS} leaves, in post-order: first the ones that share most words with
 * the node's title and goal, then the latest. Among leaves before the node a later one never shares
 * a shorter id prefix with it, so "latest" also means "nearest branch first".
 */
const keptLeaves = (
  leaves: readonly Leaf[],
  node: InventionNode,
): readonly Leaf[] => {
  if (leaves.length <= OWNERSHIP_ROWS) return leaves;
  const words = wordsOf(`${node.title} ${node.goal}`);
  return leaves
    .map((leaf) => ({ leaf, shared: sharedWords(words, leaf) }))
    .sort((a, b) => b.shared - a.shared || b.leaf.at - a.leaf.at)
    .slice(0, OWNERSHIP_ROWS)
    .map(({ leaf }) => leaf)
    .sort((a, b) => a.at - b.at);
};

/**
 * The planner brief section that shows the earlier leaves a node may depend on, one row per leaf:
 * `- <id> <title>: <files it owns> | <first line of its interface>`. Empty when the node is unknown
 * or no buildable leaf comes before it. It reads the ledger only.
 */
export const ownershipSection = (
  ledger: InventionLedger,
  nodeId: string,
): string => {
  const node = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  if (node === undefined) return "";
  const leaves = leavesBefore(ledger, nodeId);
  if (leaves.length === 0) return "";
  const kept = keptLeaves(leaves, node);
  const hidden = leaves.length - kept.length;
  const unlisted =
    hidden === 1
      ? "1 more earlier leaf is not listed."
      : `${hidden} more earlier leaves are not listed.`;
  return [
    "## Earlier leaves this node may use",
    USE,
    kept.map(rowOf).join("\n"),
    ...(hidden === 0 ? [] : [unlisted]),
    SPLIT,
  ].join("\n\n");
};
