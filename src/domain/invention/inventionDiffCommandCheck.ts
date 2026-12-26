import { diffPlanOf, type DiffOptionFields } from "./inventionDiffPlan.js";

/** A check of a recorded test_command that runs `invention-diff`: its options must make a run that can pass and can fail. */

/** The word that names the differential test runner in a test_command. */
const COMMAND = "invention-diff";
/** The time limit of the command when none is given. It is only passed on; no check reads it. */
const DEFAULT_TIMEOUT_MS = 10_000;
/** Decimal digits only, which is how the command reads a number. */
const WHOLE_NUMBER = /^[0-9]+$/u;

/** The options no run can do without. */
const REQUIRED = ["--subject", "--corpus"];
/** The options that take a value. */
const VALUE_OPTIONS = new Set([
  ...REQUIRED,
  "--oracle",
  "--timeout-ms",
  "--expected-ext",
  "--expected-failures",
  "--manifest",
  "--stages",
]);
/** The options that take none. */
const SWITCHES = new Set(["--stdin", "--summary"]);

/** What the words after the command word give. */
interface DiffWords {
  /** The value of each option that takes one, by its name, in the order of first use. An option that got no value has the empty text. */
  readonly values: ReadonlyMap<string, string>;
  /** The switches that are given. */
  readonly switches: ReadonlySet<string>;
}

/** `--timeoutMs` as `--timeout-ms`: the command takes both spellings of a long name. */
const kebab = (name: string): string =>
  name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);

/**
 * Reads the words as the command does. Only a word that starts with `--` names an option. One
 * that takes a value has it after `=`, or in the next word, whatever that word is; of two uses of
 * one option the last wins; a switch takes nothing. Every other word is skipped.
 */
const readWords = (words: readonly string[]): DiffWords => {
  const values = new Map<string, string>();
  const switches = new Set<string>();
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    index += 1;
    // Else `kebab` would make `--subject` of `-Subject`, a word the command refuses.
    if (!word.startsWith("--")) continue;
    const cut = word.indexOf("=");
    const name = kebab(cut < 0 ? word : word.slice(0, cut));
    if (cut < 0 && SWITCHES.has(name)) switches.add(name);
    if (!VALUE_OPTIONS.has(name)) continue;
    if (cut < 0) {
      values.set(name, words[index] ?? "");
      index += 1;
    } else {
      values.set(name, word.slice(cut + 1));
    }
  }
  return { values, switches };
};

/** A problem that shows in the option words alone: a missing option, a missing value, a time limit that is no number. */
const optionProblem = (
  values: ReadonlyMap<string, string>,
): string | undefined => {
  for (const name of REQUIRED)
    if (!values.has(name))
      return `test_command runs invention-diff without ${name}`;
  for (const [name, value] of values)
    if (value.trim() === "") return `test_command gives ${name} no value`;
  const timeout = values.get("--timeout-ms");
  if (timeout !== undefined && !WHOLE_NUMBER.test(timeout))
    return "test_command gives --timeout-ms a value that is not a whole number";
  return undefined;
};

/** The option fields that `diffPlanOf` checks. */
const fieldsOf = ({ values, switches }: DiffWords): DiffOptionFields => ({
  subject: values.get("--subject") ?? "",
  oracle: values.get("--oracle"),
  expectedExt: values.get("--expected-ext"),
  stdin: switches.has("--stdin"),
  timeoutMs: Number(values.get("--timeout-ms") ?? DEFAULT_TIMEOUT_MS),
  expectedFailures: values.get("--expected-failures"),
  manifest: values.get("--manifest"),
  summary: switches.has("--summary"),
  stages: values.get("--stages"),
});

const sameWords = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  left.every((word, index) => word === right[index]);

/** A problem that shows once the options are checked: the command would refuse them, or the oracle is the subject. */
const planProblem = (words: DiffWords): string | undefined => {
  const plan = diffPlanOf(fieldsOf(words));
  if (!plan.ok)
    return `test_command's invention-diff options are wrong: ${plan.error}`;
  const { subject, oracle } = plan.value;
  if (oracle !== undefined && sameWords(subject, oracle))
    return "test_command compares a command with itself (--subject equals --oracle), so it can never fail";
  return undefined;
};

/**
 * The reason a new test_command is refused for the way it runs `invention-diff`, or undefined when
 * it is fine or runs something else. The command word is the first word that ends in
 * `invention-diff`, the test `endToEndGaps` uses; only the words after it are read. The first
 * problem wins: no `--subject`; no `--corpus`; an option with no value; a `--timeout-ms` that is
 * not a whole number; options the command would refuse (the error of `diffPlanOf`); an oracle that
 * is the subject word for word, a comparison that can never fail.
 */
export const diffCommandProblem = (
  command: readonly string[],
): string | undefined => {
  const at = command.findIndex((word) => word.endsWith(COMMAND));
  if (at < 0) return undefined;
  const words = readWords(command.slice(at + 1));
  return optionProblem(words.values) ?? planProblem(words);
};
