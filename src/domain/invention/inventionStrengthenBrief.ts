import { KERNEL_EXPECT, bootExpectPath } from "./inventionBootTestCommand.js";
import {
  colocatedTestFile,
  suggestedTestPath,
} from "./inventionColocatedTestPath.js";

/** One mutant no test caught. */
export interface InventionSurvivor {
  readonly file: string;
  readonly line: number;
  readonly operator: string;
  readonly column?: number;
  readonly original?: string;
  readonly replacement?: string;
  readonly source?: string;
}

/** The node the brief is for. */
export interface InventionStrengthenNode {
  readonly node_id: string;
  readonly title: string;
  readonly files: readonly string[];
  /** The leaf's recorded test files. */
  readonly test_files?: readonly string[];
  /** Test files that exist in the workspace. */
  readonly workspace_tests?: readonly string[];
}

/** A mutation run of the node's files. */
export interface InventionMutationRun {
  readonly mutants: number;
  readonly killed: number;
  readonly survivors: readonly InventionSurvivor[];
}

const COMPARISONS = new Set([
  "===->!==",
  "!==->===",
  "==->!=",
  "!=->==",
  "<=->>",
  ">=-><",
  "<->>=",
  ">-><=",
]);
const FLAGS = new Set([
  "true->false",
  "false->true",
  "True->False",
  "False->True",
]);

const hintFor = (operator: string): string => {
  if (operator === "n->n+1")
    return "Test the exact boundary: accept N and refuse N+1.";
  if (["&&->||", "||->&&", "and->or", "or->and"].includes(operator))
    return "Use an input where one operand is true and the other false.";
  if (COMPARISONS.has(operator))
    return "Test both sides of the comparison, including the equal case.";
  if (FLAGS.has(operator))
    return "Test what the flag controls, with it on and off.";
  return "Add a test that distinguishes the original code from the edit.";
};

const bulletOf = (survivor: InventionSurvivor): string => {
  const at =
    survivor.column === undefined
      ? `${survivor.file}:${survivor.line}`
      : `${survivor.file}:${survivor.line}:${survivor.column}`;
  const edit =
    survivor.original === undefined || survivor.replacement === undefined
      ? ""
      : ` (\`${survivor.original}\` -> \`${survivor.replacement}\`)`;
  const where = `\`${at}\` changes \`${survivor.operator}\`${edit}`;
  const context =
    survivor.source === undefined ? "" : ` in \`${survivor.source.trim()}\``;
  return `- ${where}${context}. ${hintFor(survivor.operator)}`;
};

/**
 * A suggested path as the brief names it. A kernel boot test is two files, so it comes with its
 * expect file. The real kernel (`src/kmain.c`) has no test file, only its expect file, which holds
 * no test code: the brief says what to add there and which command checks it.
 */
const namedTest = (test: string): string => {
  if (test === KERNEL_EXPECT)
    return `\`${test}\` (the real kernel's expected serial lines: add a line that only the correct code prints; plain \`make boot\` checks it)`;
  const expect = bootExpectPath(test);
  return expect === undefined
    ? `\`${test}\``
    : `\`${test}\` (with its expected serial lines in \`${expect}\`)`;
};

const placementLine = (
  node: InventionStrengthenNode,
  survivors: readonly InventionSurvivor[],
): string[] => {
  const known = {
    recorded: node.test_files ?? [],
    workspace: node.workspace_tests ?? [],
  };
  const paths = survivors.flatMap((survivor) => {
    const test = suggestedTestPath(survivor.file, known);
    return test === null
      ? []
      : [{ test, colocated: colocatedTestFile(survivor.file) === test }];
  });
  const tests = [...new Set(paths.map((path) => namedTest(path.test)))];
  if (tests.length === 0) return [];
  // The kernel's expect file is no test file: the closing sentence is about the others only.
  const files = paths.filter((path) => path.test !== KERNEL_EXPECT);
  const discovery = files.every((path) => path.colocated)
    ? " A new test file there joins this leaf on the next reverify_invention."
    : " The test runner discovers tests there.";
  const joins = files.length === 0 ? "" : discovery;
  return [`Write the new tests in ${tests.join(", ")}.${joins}`, ""];
};

/** Markdown asking for stronger tests when the mutation score is below `minScore`, else null. */
export const strengthenBrief = (
  node: InventionStrengthenNode,
  run: InventionMutationRun,
  minScore: number,
): string | null => {
  if (run.mutants === 0 || run.killed / run.mutants >= minScore) return null;
  const score = (run.killed / run.mutants).toFixed(2);
  const files =
    node.files.length === 0 ? "" : ` Files: ${node.files.join(", ")}.`;
  return [
    `# Strengthen the tests of node ${node.node_id} ${node.title}`,
    "",
    `Mutation score ${run.killed}/${run.mutants} (${score}); the minimum is ${minScore.toFixed(2)}.${files}`,
    "",
    "These edits to the code were not caught by any test. Add a test that fails for each one:",
    "",
    ...run.survivors.map(bulletOf),
    "",
    ...placementLine(node, run.survivors),
  ].join("\n");
};
