import { isDiffArgument } from "./inventionChildTestsOnly.js";
import {
  compilerKindOf,
  type CompilerGoal,
} from "./inventionCompilerConventions.js";
import { isTestDataFile } from "./inventionTestData.js";

/** What the builder section is built from: the goal, the node's planned files and its own test command when it has one. */
export interface CompilerBuilderInput extends CompilerGoal {
  readonly files: readonly string[];
  readonly testCommand?: readonly string[];
}

const GOLDEN_OPTION = "--expected-ext";
const ORACLE_OPTION = "--oracle";

const RULES: readonly string[] = [
  "Test a pass on small inputs written in the text form of its input, and compare its printed output with expected text; a unit test runs no earlier stage.",
  "Printed forms are deterministic: no addresses, no times, no order that depends on hashing.",
  "Every error path gives a message and a non-zero exit code, never a crash.",
  "Expected text comes from the language rules or from the reference, never from the code under test without checking it.",
  "Never delete or weaken a corpus file, an expected file or an expected-failures line to make a test pass.",
];

const ORACLE_RULE =
  "This node is tested by the corpus programs, not by a test file: the subject command and the oracle command both run on each program, and their exit codes and stdout must be equal.";
const DATA_RULE =
  "The planned files in a corpus or golden folder are test data: every program there must mean one thing (no undefined or unspecified behaviour, bounded loops).";

/** The value of an option given as `--name value` or `--name=value`: undefined when the option is absent, empty when it has no value. */
const optionValue = (
  command: readonly string[],
  name: string,
): string | undefined => {
  const at = command.indexOf(name);
  if (at >= 0) return command[at + 1] ?? "";
  const joined = command.find((word) => word.startsWith(`${name}=`));
  return joined?.slice(name.length + 1);
};

const goldenRule = (suffix: string): string => {
  const named =
    suffix === "" || suffix.startsWith("-")
      ? "the suffix that --expected-ext names"
      : `\`${suffix}\``;
  return `This node is tested by corpus files with expected files, not by a test file: the expected stdout of a corpus file is in the file of the same path plus ${named}, and its expected exit code is 0, or the number in the file of the same path plus \`.exit\`.`;
};

/** What drives the test: expected files, an oracle, or an ordinary test runner. */
export const corpusTestRule = (
  command: readonly string[] | undefined,
): string | undefined => {
  if (command === undefined) return undefined;
  const suffix = optionValue(command, GOLDEN_OPTION);
  if (suffix !== undefined) return goldenRule(suffix);
  const runsDiff = command.some(isDiffArgument);
  const oracle = optionValue(command, ORACLE_OPTION) !== undefined;
  return runsDiff && oracle ? ORACLE_RULE : undefined;
};

/**
 * The section `## Compiler conventions` of a builder brief, or the empty string when the invention
 * reads as neither a compiler nor an interpreter. The rules are the same at every depth; a rule is
 * added for a test command that runs golden files or an oracle, and for planned test data.
 */
export const compilerBuilderConventions = (
  input: CompilerBuilderInput,
): string => {
  const kind = compilerKindOf(input);
  if (kind === undefined) return "";
  const article = kind === "compiler" ? "a compiler" : "an interpreter";
  const testRule = corpusTestRule(input.testCommand);
  const rules = [
    ...RULES,
    ...(testRule === undefined ? [] : [testRule]),
    ...(input.files.some((file) => isTestDataFile(file)) ? [DATA_RULE] : []),
  ];
  return [
    "## Compiler conventions",
    "",
    `This invention reads as ${article} because its name or goal says so; ignore this section if this node is not part of a language implementation.`,
    ...rules.map((rule) => `- ${rule}`),
  ].join("\n");
};
