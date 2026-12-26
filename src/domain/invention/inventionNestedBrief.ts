import {
  INVENTION_MAX_NODES,
  type InventionLedger,
} from "./inventionLedger.js";
import { nestedInventions, type NestedLeaf } from "./inventionNested.js";
import { nestedFolder } from "./inventionNestedSource.js";
import { precedesInPostOrder } from "./inventionTreeShape.js";

// inventionNextAction.ts, inventionBriefSections.ts and inventionPlanBrief.ts come to import this
// file. It must not import inventionNestedDigest.ts or inventionProgress.ts: both reach
// inventionNextAction.ts, which would close a cycle.

/** From this many nodes on, the planner brief advises nested inventions for what is left to plan. */
export const NESTED_ADVICE_NODES = 400;

/** Most characters of a nested invention's interface that one row of the brief shows. */
const INTERFACE_CHARS = 300;

/** The line the planner's list of decisions gains when its brief holds the nested section. */
export const NESTED_DECISION_LINE =
  '- nested invention: { "kind": "buildable", "interface": "the files, functions and types the rest of this tree may use, with paths from the root of this workspace", "approach": "...", "test_plan": "...", "estimated_loc": 1, "depends_on": [], "existing": { "source": { "kind": "invention", "path": "mm", "runner": "c" } } } (no files)';

const INTRO =
  "A nested invention is one leaf of this tree that stands for a whole subsystem. The subsystem is planned, built and tested as an invention of its own, in its own folder of this workspace.";

const RULES = [
  "- When: prefer nesting a self-contained subsystem that needs more than about 30 leaves (about 2,000 lines). Nest a subsystem the goal explicitly calls out, whatever its size.",
  '- How: decide it buildable with "existing": { "source": { "kind": "invention", "path": "...", "runner": "..." } }. path is a new folder of this workspace. runner is its kind of project: node, python, c or kernel. Give no files and an empty depends_on. Its interface is the contract: name the files, functions and types the rest of this tree may use, with paths from the root of this workspace.',
  "- Self-contained: it cannot use files of this tree or of another nested invention. What it needs from outside it declares itself (a port header it owns, or callbacks). Its own tests supply simple versions, and a leaf of this tree joins it to the rest.",
  "- Use: a leaf of this tree that uses it lists its node id in depends_on and names its files by path.",
].join("\n");

const EARLIER = "Nested inventions decided earlier in this tree:";

const MAKE_PARTS =
  'The scaffolded Makefile discovers a part by its Makefile and src entry one or two folders below the root (mm or drivers/gpu). Its src/*.c except src/kmain.c joins the host tests and the kernel. The kernel also builds the part’s arch/ and drivers/ sources except arch/boot.S. Include headers by relative path, for example #include "../mm/src/pfa.h". Prefix every global with the part’s name because the parts link together. A kernel part uses runner kernel for hardware code or runner c for pure logic.';

/** What the planner brief knows about nested inventions besides the ledger. */
interface NestedBriefOptions {
  /** True when the request asked for nested inventions (its `nested` flag). */
  readonly offer?: boolean;
  /** The workspace's test runner command; the C sentences are added when it starts with `make`. */
  readonly runner?: readonly string[];
}

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The text as one line, cut to its first {@link INTERFACE_CHARS} characters. It counts whole code points, so no pair is cut in half, and marks a cut. */
const headOf = (text: string): string => {
  const chars = Array.from(oneLine(text));
  return chars.length > INTERFACE_CHARS
    ? `${chars.slice(0, INTERFACE_CHARS).join("")}...`
    : chars.join("");
};

/** The folder as the texts name it: normalized, with one trailing slash. */
const folderOf = (path: string): string => `${nestedFolder(path)}/`;

/** One row of the list: `- <id> <title>, folder <folder>/: <start of the interface>`. */
const rowOf = (ledger: InventionLedger, leaf: NestedLeaf): string => {
  const node = ledger.nodes[leaf.node_id];
  const decision = node?.decision;
  const face = decision?.kind === "buildable" ? decision.interface : "";
  return `- ${leaf.node_id} ${oneLine(node?.title ?? "")}, folder ${folderOf(leaf.path)}: ${headOf(face)}`;
};

/** The nested leaves that come before the node in post-order, so the node may depend on them; empty when there is none. */
const earlierList = (
  ledger: InventionLedger,
  nodeId: string,
  nested: readonly NestedLeaf[],
): string => {
  const rows = nested
    .filter((leaf) => precedesInPostOrder(leaf.node_id, nodeId))
    .map((leaf) => rowOf(ledger, leaf));
  return rows.length === 0 ? "" : [EARLIER, ...rows].join("\n");
};

/** The advice of a tree that nears the size one ledger can hold; empty below {@link NESTED_ADVICE_NODES} nodes. */
const sizeAdvice = (ledger: InventionLedger): string => {
  const count = Object.keys(ledger.nodes).length;
  return count < NESTED_ADVICE_NODES
    ? ""
    : `This tree holds ${count} nodes and one tree can hold at most ${INVENTION_MAX_NODES}. Prefer nested inventions for the subsystems that are left.`;
};

/**
 * The planner brief section on nested inventions: when and how to decide one, the ones decided
 * earlier in the tree, the size advice and, for a make runner, how C parts are compiled in.
 * Empty unless the request offers nested inventions or the ledger already holds a nested leaf,
 * so a brief of a tree that does not use them is the same text as before.
 */
export const nestedSection = (
  ledger: InventionLedger,
  nodeId: string,
  options: NestedBriefOptions = {},
): string => {
  const nested = nestedInventions(ledger);
  if (options.offer !== true && nested.length === 0) return "";
  return [
    `## Nested inventions\n\n${INTRO}`,
    RULES,
    earlierList(ledger, nodeId, nested),
    sizeAdvice(ledger),
    options.runner?.[0] === "make" ? MAKE_PARTS : "",
  ]
    .filter((part) => part !== "")
    .join("\n\n");
};

/** The next-step text for a nested leaf: finish the invention in its folder, then pin it here with no files. */
export const nestedGuidance = (path: string): string =>
  `This node is a nested invention: a subsystem with its own ledger in the folder ${folderOf(path)} of this workspace. IA pins it and does not build it here. Run the invention tools (or ia invent) with that folder as the workspace until the invention there is complete; start it from this node's goal and interface when the folder holds no invention yet, and reverify it there when its files changed after it was complete. Then call submit_invention_build for this node with files [], test_files [] and edited_files [].`;

/** What a brief shows for an upstream node that is a nested invention, in place of its recorded files. */
export const nestedUpstreamLine = (path: string): string =>
  `nested invention in ${folderOf(path)} (read its files there and use them by relative path; never edit them)`;
