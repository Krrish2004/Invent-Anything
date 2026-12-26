import type { InventionNode } from "./inventionLedger.js";
import type {
  RepairFailure,
  RepairSuspect,
  RepairTarget,
} from "./inventionRepairRequests.js";

const OUTPUT_TAIL = 4000;
const MAX_LISTED = 50;
const SAFE_WORD = /^[\w@%+=:,./-]+$/u;

/** A command word as a shell reads it back: quoted when it holds a space or a shell character. */
const shellWord = (word: string): string =>
  SAFE_WORD.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/** The command in backticks, as one shell line. */
const commandLine = (command: readonly string[]): string =>
  `\`${command.map(shellWord).join(" ")}\``;

/** The paths in backticks, at most 50 of them, then the count of the rest; `none` without a path. */
const listed = (paths: readonly string[]): string => {
  if (paths.length === 0) return "none";
  const shown = paths.slice(0, MAX_LISTED).map((path) => `\`${path}\``);
  const rest = paths.length - MAX_LISTED;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
};

/** The text in a code fence that is longer than any run of backticks in it, so the text cannot close the fence. */
const fenced = (text: string): string => {
  const runs: readonly string[] = text.match(/`+/gu) ?? [];
  const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return [fence, text, fence].join("\n");
};

/** What fails, with the end of its output; or the change order, with the command that checks it. */
const failureSection = (failure: RepairFailure): string => {
  const command = commandLine(failure.command);
  if (failure.change !== undefined)
    return [
      "## Change order",
      failure.change,
      "When you are done this command must pass:",
      command,
    ].join("\n\n");
  const tail = failure.output.trimEnd().slice(-OUTPUT_TAIL);
  return [
    "## What fails",
    "This command fails:",
    command,
    ...(tail === ""
      ? ["It printed no output."]
      : ["The end of its output:", fenced(tail)]),
  ].join("\n\n");
};

/** The node's goal, then what joins it: the glue of a split or the interface of a leaf. */
const nodeSection = (node: InventionNode): string => {
  const { decision } = node;
  const joined =
    decision?.kind === "split"
      ? [`Glue: ${decision.glue}`]
      : decision?.kind === "buildable"
        ? [`Interface: ${decision.interface}`]
        : [];
  return ["## The node", node.goal, ...joined].join("\n\n");
};

const suspectLine = (suspect: RepairSuspect): string => {
  const { node_id: id, title, files, test_files: tests, why } = suspect;
  const command = suspect.test_command ?? [];
  const run = command.length === 0 ? "" : ` Run: ${commandLine(command)}.`;
  const reasons = why.length === 0 ? "not ranked" : why.join("; ");
  return `- Node ${id} ${title}. Source: ${listed(files)}. Tests: ${listed(tests)}.${run} Why: ${reasons}`;
};

const omittedNote = (omitted: number): string[] => {
  if (omitted <= 0) return [];
  const more = omitted === 1 ? "leaf is" : "leaves are";
  return [
    `${omitted} more ${more} upstream and not listed. If the fault is in none of the listed leaves, change nothing and name the file you suspect in your final message.`,
  ];
};

const nestedNote = (nested: readonly string[]): string[] => {
  if (nested.length === 0) return [];
  return [
    `Nested inventions upstream are not yours to change; their repair runs in their own folder: ${listed(nested)}.`,
  ];
};

/** The suspects, one line each, then what is not listed: the candidates left out and the nested inventions. */
const leavesSection = (target: RepairTarget): string => {
  const lines = target.suspects.map(suspectLine);
  return [
    "## Leaves you may change",
    lines.length === 0 ? "None is listed." : lines.join("\n"),
    ...omittedNote(target.omitted),
    ...nestedNote(target.nested),
  ].join("\n\n");
};

/** The rule on new tests: with `requireRed` IA demands a test that fails on the old code, else the brief only asks for one. */
const testRule = (requireRed: boolean, order: boolean): string => {
  if (!requireRed)
    return order
      ? "Add a test of the change to each leaf you change where you can."
      : "Add a test of the fault to the leaf you fix where you can.";
  const first = order
    ? "Before you change a leaf, add a test to its test file that fails without the change."
    : "Before you fix a leaf, add a test to its test file that fails for the same reason as the command.";
  return `${first} IA runs your new tests against the old code and refuses a change whose tests do not fail there.`;
};

/** The rules name what IA puts in force after the run. A change order has no fault and no failing node, so its rules say "the change" and name the node. */
const rulesSection = (target: RepairTarget): string => {
  const order = target.failure.change !== undefined;
  const subject = order ? `node ${target.node_id}` : "the failing node";
  const check = order ? "the command above" : "the failing command";
  const rules = [
    order
      ? "Make the change in the source of the listed leaves, so that the command passes."
      : "Find the leaf at fault and fix its source, so that the command passes.",
    "Edit only the listed leaves' source and test files. IA leaves unattributed new files in place and stops this repair.",
    testRule(target.require_red, order),
    "You may add test cases. Never change or remove an existing test case, expected output or corpus file: IA runs the old tests as they were against your change. If the contract of a leaf itself must change, change nothing and say so in your final message: that needs an amended decision, not a repair.",
    ...(target.test_files.length > 0
      ? [
          `Do not change the test files of ${subject}: ${listed(target.test_files)}. IA restores them.`,
        ]
      : []),
    `Run the tests of each leaf you change, then ${check}, if you can.`,
    "This task changes existing files: write no new implementation file.",
    "Do not call any IA tool.",
  ];
  return [
    "## Rules for this task",
    rules.map((rule) => `- ${rule}`).join("\n"),
  ].join("\n\n");
};

/**
 * The brief for a builder that repairs a failing node, or carries out a change order: what fails
 * (or the change), the node, the leaves it may change and the rules of the task. No trailing
 * newline, so that `repairAttemptNote` can follow.
 */
export const repairBrief = (
  target: RepairTarget,
  node: InventionNode,
): string =>
  [
    `# Repair node ${target.node_id}: ${node.title}`,
    failureSection(target.failure),
    nodeSection(node),
    leavesSection(target),
    rulesSection(target),
  ].join("\n\n");

/** A line that names the paths; no line without a path. */
const undoneLine = (what: string, paths: readonly string[]): string[] =>
  paths.length === 0 ? [] : [`${what}: ${paths.join(", ")}`];

/** What the brief of the next attempt gains after a failed one: why it failed, and what IA undid. */
export const repairAttemptNote = (
  n: number,
  failed: string,
  undone: {
    readonly restored: readonly string[];
    readonly removed: readonly string[];
  },
): string =>
  [
    `\n\n## Attempt ${n} failed`,
    "",
    failed,
    ...undoneLine("IA restored files you may not change", undone.restored),
    ...undoneLine("IA removed new tests of the listed leaves", undone.removed),
  ].join("\n");
