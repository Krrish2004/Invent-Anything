import { z } from "zod";
import type { CompletenessAnswer } from "./inventionCompletenessAnswer.js";
import {
  INVENTION_ROOT_ID,
  type InventionLedger,
  type InventionNode,
} from "./inventionLedger.js";
import { inventionSpendSchema } from "./inventionSpend.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { depthOf, preOrder } from "./inventionTreeShape.js";

/** Most characters of node lines in the brief's tree, of one node line, and most paths one list shows. */
const TREE_LIMIT = 60_000;
const LINE_LIMIT = 2_000;
const MAX_LISTED = 20;
/** The limits of an answer entry that the brief states; they mirror the completeness answer schema. */
const MAX_NAMED = 16;
const NOTE_LIMIT = 400;

/** Text on one line: every run of white space becomes one space. */
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** What the completeness critic found: how many requirement sentences the goal has, and which of them no node and test cover. */
export const completenessSchema = z.strictObject({
  requirements: z.int().min(0),
  uncovered: z.array(
    z.strictObject({
      id: z.int().min(1),
      sentence: z.string(),
      note: z.string().exactOptional(),
    }),
  ),
  spend: inventionSpendSchema.exactOptional(),
  suggested_next: z.literal("extend_invention_tree").exactOptional(),
});

/** Inferred type of {@link completenessSchema}. */
export type Completeness = z.infer<typeof completenessSchema>;

type Uncovered = Completeness["uncovered"][number];
type AnswerEntry = CompletenessAnswer["requirements"][number];
type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const ROLE =
  "You check whether a finished invention covers its goal. You may only read: use Read, Glob and Grep, and run nothing. Read a test before you call a requirement covered by it.";

const TREE_LEAD =
  "One line per node, parent before children: its id, title, kind and status. A buildable node adds its files, its test files and its test command; a split with an integration test adds its test command. A command is an argv list, as JSON. When the tree is too long to list here, its deepest nodes are left out and the last line counts them. The ledger is `.ia/invention.json`.";

const TASK = `## What to do

For each requirement, name the nodes that implement it, by id, and the tests that exercise it: test files, or a test command of the tree. Mark a requirement covered only when a test you read would fail if the requirement were not met. Otherwise answer \`covered: false\` with a \`note\` that says what is missing. A requirement that only introduces the ones after it (a heading, or a line that ends with a colon) is covered when they are: give it their nodes and tests. IA takes a requirement as covered only with at least one node id of the tree and one test.`;

const EXAMPLE: CompletenessAnswer = {
  requirements: [
    { id: 1, covered: true, nodes: ["1.1"], tests: ["tests/test_pool.c"] },
    {
      id: 2,
      covered: false,
      nodes: [],
      tests: [],
      note: "No test fails when the library calls malloc.",
    },
  ],
};

const ANSWER = `## Answer shape\n\n${JSON.stringify(EXAMPLE, null, 2)}\n\nGive one entry for each requirement, with its number as \`id\`. Name at most ${MAX_NAMED} nodes and at most ${MAX_NAMED} tests in an entry, and keep a \`note\` within ${NOTE_LIMIT} characters. Print only the JSON answer as your final output.`;

/** The paths in backticks, at most 20 of them, then the count of the rest; `none` for no path. */
const listed = (paths: readonly string[]): string => {
  if (paths.length === 0) return "none";
  const shown = paths.slice(0, MAX_LISTED).map((path) => `\`${path}\``);
  const rest = paths.length - shown.length;
  return `${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
};

const commandPart = (command: readonly string[]): string =>
  `test command ${JSON.stringify(command)}`;

/** What a node's line says after its status: the files, test files and test command of a buildable node, the test command of a split with an integration test; from the build when there is one, else from the decision. */
const workOf = (node: InventionNode): string[] => {
  const { decision, build } = node;
  if (decision?.kind === "split") {
    const command = build?.test_command ?? decision.test_command;
    return decision.integration === "none" || command === undefined
      ? []
      : [commandPart(command)];
  }
  if (decision?.kind !== "buildable") return [];
  // The build of an existing leaf holds no file and no test, only the command that pins it.
  if (decision.existing !== undefined)
    return ["existing software, pinned and not built"];
  const files = build?.files.map((file) => file.path) ?? decision.files ?? [];
  const tests = build?.test_files.map((file) => file.path) ?? [];
  const command = build?.test_command ?? decision.test_command;
  return [
    `files ${listed(files)}`,
    `tests ${listed(tests)}`,
    ...(command === undefined ? [] : [commandPart(command)]),
  ];
};

/** At most `limit` characters of `text`, cut with an ellipsis. */
const cut = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const nodeLine = (node: InventionNode, statuses: Statuses): string => {
  const kind = node.decision?.kind ?? "undecided";
  const status = statuses.get(node.node_id) ?? "unknown";
  const head = `- \`${node.node_id}\` ${oneLine(node.title)} (${kind}, ${status})`;
  const work = workOf(node);
  const line = work.length === 0 ? head : `${head}: ${work.join("; ")}`;
  return cut(line, LINE_LIMIT);
};

/** The tree in pre-order, one line per node. Node lines that together would pass 60 000 characters are cut from the bottom: the shallowest nodes stay, so a cut tree still shows every area, and a last line counts the nodes left out. */
const treeSection = (ledger: InventionLedger, statuses: Statuses): string => {
  const rows = preOrder(ledger.nodes).flatMap((id) => {
    const node = ledger.nodes[id];
    return node === undefined ? [] : [{ id, line: nodeLine(node, statuses) }];
  });
  // The running size only grows, so the rows that fit are the first ones by depth. The sort is stable: the rows of one depth keep their pre-order.
  let size = 0;
  const byDepth = rows.toSorted((a, b) => depthOf(a.id) - depthOf(b.id));
  const fits = byDepth.filter(({ line }) => {
    size += line.length + 1;
    return size <= TREE_LIMIT;
  });
  const kept = new Set(fits);
  const lines = rows.filter((row) => kept.has(row)).map(({ line }) => line);
  const rest = rows.length - lines.length;
  const more = `${rest} more node(s) are not listed; read .ia/invention.json.`;
  return [
    "## Tree",
    "",
    TREE_LEAD,
    "",
    ...lines,
    ...(rest > 0 ? [more] : []),
  ].join("\n");
};

/** The Markdown brief that asks a read-only critic which nodes and tests cover each requirement sentence of the goal. */
export const completenessBrief = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  sentences: readonly string[],
): string => {
  const goal = ledger.nodes[INVENTION_ROOT_ID]?.goal ?? "";
  const numbered = sentences.map((sentence, at) => `R${at + 1}. ${sentence}`);
  return [
    `# Completeness check of ${oneLine(ledger.name)}`,
    ROLE,
    `## Goal\n\n${goal.trim()}`,
    `## Requirements\n\n${numbered.join("\n")}`,
    treeSection(ledger, statuses),
    TASK,
    ANSWER,
  ].join("\n\n");
};

const NOT_JUDGED = "the critic did not judge it";
const UNPROVEN = "covered was claimed without an existing node and a test";

/** True when the entry claims cover and names a node of the ledger and a test. */
const proves = (entry: AnswerEntry, ledger: InventionLedger): boolean =>
  entry.covered &&
  entry.nodes.some((id) => Object.hasOwn(ledger.nodes, id.trim())) &&
  entry.tests.some((test) => test.trim() !== "");

const noteOf = (entry: AnswerEntry | undefined): string | undefined => {
  if (entry === undefined) return NOT_JUDGED;
  if (entry.covered) return UNPROVEN;
  const note = oneLine(entry.note ?? "");
  return note === "" ? undefined : note;
};

/**
 * The requirements the critic's answer leaves uncovered, numbered from 1 in sentence order. IA never takes the claim alone: a requirement is covered only by an entry with its id that says covered and names at least one node of the ledger and one non-empty test.
 * Each other one is listed with why: the entry's note, that the critic did not judge it, or that the claim named no existing node and test.
 */
export const uncoveredRequirements = (
  sentences: readonly string[],
  answer: CompletenessAnswer,
  ledger: InventionLedger,
): Uncovered[] =>
  sentences.flatMap((sentence, index) => {
    const id = index + 1;
    const entries = answer.requirements.filter((entry) => entry.id === id);
    if (entries.some((entry) => proves(entry, ledger))) return [];
    const note = noteOf(entries[0]);
    return [{ id, sentence, ...(note !== undefined && { note }) }];
  });

const INSTRUCTION =
  "write the missing files and tests, place them with extend_invention_tree, then build.";

/** The limitation lines for the uncovered requirements: one per requirement, then a line that counts them and says what to do; none when all are covered. */
export const completenessLimitations = (
  uncovered: readonly Uncovered[],
): string[] =>
  uncovered.length === 0
    ? []
    : [
        ...uncovered.map(
          ({ id, sentence, note }) =>
            `Requirement ${id} of the goal has no covering node or test: "${sentence}"${note === undefined ? "" : ` (${note})`}`,
        ),
        `${uncovered.length} requirement(s) of the goal are not covered; ${INSTRUCTION}`,
      ];

/** The guidance of the next step when requirements are uncovered: their ids and what to do about them. */
export const completenessGuidance = (
  uncovered: readonly Uncovered[],
): string => {
  if (uncovered.length === 0)
    return "Every requirement of the goal is covered by a node and a test.";
  const ids = uncovered.map(({ id }) => id).join(", ");
  return `Every node is built and verified, but ${uncovered.length} requirement(s) of the goal are not covered (ids ${ids} in completeness.uncovered): ${INSTRUCTION}`;
};
