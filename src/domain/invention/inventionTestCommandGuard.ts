import { diffCommandProblem } from "./inventionDiffCommandCheck.js";

/** A check of a new test_command: it is no inline script, no shell one-liner and no differential run that cannot fail. */

/**
 * The commands a builder may run, as plain text: the `Bash(<prefix>:*)` entries of
 * `CLAUDE_BUILDER_TOOLS` in `src/cli/inventionBuilderCommand.ts`, which the domain may not import.
 * `tests/boundary/cli/inventionTestRunnerPrefixes.test.ts` keeps the two lists equal.
 */
export const TEST_RUNNER_PREFIXES: readonly string[] = [
  "npm test",
  "npx vitest",
  "node --test",
  "python -m pytest",
  "python3 -m pytest",
  "go test",
  "cargo test",
  "make test",
  "make boot",
];

/** The words of each prefix. */
const RUNNER_WORDS = TEST_RUNNER_PREFIXES.map((prefix) => prefix.split(" "));

/** How a program takes a script as text. */
interface Inline {
  /** The option words that give the script. */
  readonly flags: readonly string[];
  /** The word that ends the program's own options: the words after it are not read. */
  readonly end?: string;
}

/** Node and its like. `-pe` is `-p` and `-e` in one word. */
const NODE: Inline = { flags: ["-e", "--eval", "-p", "--print", "-pe"] };
/** After `-m <module>` the words belong to the module: in `python -m pytest -c pytest.ini` the `-c` names a file. */
const PYTHON: Inline = { flags: ["-c"], end: "-m" };
/** Perl and Ruby. */
const PERL: Inline = { flags: ["-e"] };

/** The programs of rule (a), by the last segment of their path. */
const INLINE: ReadonlyMap<string, Inline> = new Map([
  ["node", NODE],
  ["nodejs", NODE],
  ["bun", NODE],
  ["deno", NODE],
  ["python", PYTHON],
  ["python3", PYTHON],
  ["perl", PERL],
  ["ruby", PERL],
]);

/** The programs of rule (b). */
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "dash", "zsh"]);
/** Short options of a shell in one word, as `-lc`. A shell option holds no value in its own word, so a `c` among them is `-c`. */
const OPTION_GROUP = /^-[A-Za-z]+$/u;
/** What a chain of test runner commands never holds: another way to join commands, a command substitution, a negation, a redirection or a second line. */
const FORBIDDEN = [";", "|", "`", "$(", "!", "<", ">", "\n"];
/** The gaps between the words of a command. */
const GAPS = /[ \t]+/u;
/** A word wholly wrapped in single quotes, as IA quotes the words of its own chains. */
const QUOTED = /^'[^']*'$/u;

/** True when the word is the flag, or a long flag with its value after `=`. */
const isFlag = (word: string, flag: string): boolean =>
  word === flag || (flag.startsWith("--") && word.startsWith(`${flag}=`));

/** Rule (a): the flag by which the program takes its script as text, or undefined when no word is one. */
const inlineFlag = (
  program: string,
  words: readonly string[],
): string | undefined => {
  const inline = INLINE.get(program);
  if (inline === undefined) return undefined;
  const end = inline.end === undefined ? -1 : words.indexOf(inline.end);
  const own = end < 0 ? words : words.slice(0, end);
  return inline.flags.find((flag) => own.some((word) => isFlag(word, flag)));
};

/**
 * The place of the script among the words of a shell: after a first word that groups `c` with
 * other short options (`-c` itself, `-lc`, `-ec`), else after a later `-c`. -1 when the shell is
 * given no script as text.
 */
const scriptIndex = (words: readonly string[]): number => {
  const [first = ""] = words;
  if (OPTION_GROUP.test(first) && first.includes("c")) return 1;
  const at = words.indexOf("-c");
  return at < 0 ? -1 : at + 1;
};

/** Rule (b): the script a shell runs with `-c`, or undefined when the command is no such run. A script that is not given is the empty text. */
const shellScript = (
  program: string,
  words: readonly string[],
): string | undefined => {
  if (!SHELLS.has(program)) return undefined;
  const at = scriptIndex(words);
  if (at < 0) return undefined;
  return words[at] ?? "";
};

/** The word without its quotes when it is wholly wrapped in single quotes. */
const unquoted = (word: string): string =>
  QUOTED.test(word) ? word.slice(1, -1) : word;

/** True when the words begin with the words of the prefix. */
const beginsWith = (
  words: readonly string[],
  prefix: readonly string[],
): boolean => prefix.every((word, index) => words[index] === word);

/** True when the part of a chain is one test runner command: no further ampersand, the words of a prefix first, and no inline script. */
const isRunnerCommand = (part: string): boolean => {
  if (part.includes("&")) return false;
  const words = part
    .split(GAPS)
    .filter((word) => word !== "")
    .map(unquoted);
  return (
    RUNNER_WORDS.some((prefix) => beginsWith(words, prefix)) &&
    inlineFlag(words[0] ?? "", words.slice(1)) === undefined
  );
};

/** True when the script is one or more test runner commands joined by `&&`, and nothing else. */
const isRunnerChain = (script: string): boolean =>
  !FORBIDDEN.some((sign) => script.includes(sign)) &&
  script.split("&&").every(isRunnerCommand);

/**
 * The reason a new test_command is refused because it cannot fail or checks nothing a leaf owns,
 * or undefined when it is fine. The program is the last path segment of the first word, and the
 * first rule that matches decides. (a) node, nodejs, bun or deno with `-e`, `--eval`, `-p`,
 * `--print` or `-pe`, python or python3 with `-c` before any `-m`, perl or ruby with `-e`: an
 * inline script. (b) sh, bash, dash or zsh with `-c`: a shell script, allowed only when it is
 * test runner commands (`TEST_RUNNER_PREFIXES`) joined by `&&` and holds no other shell sign.
 * (c) Every other command: the answer of `diffCommandProblem`. Call it only where new decisions
 * arrive (`newDecisionGuard`), never in event replay or adoption: old logs hold such commands.
 */
export const unsafeTestCommandReason = (
  command: readonly string[],
): string | undefined => {
  const [first = "", ...words] = command;
  const program = first.slice(first.lastIndexOf("/") + 1);
  const flag = inlineFlag(program, words);
  if (flag !== undefined)
    return `test_command runs an inline script (${program} ${flag}); write the check as a test file that the workspace's runner runs, or as a ia invention-diff run, so that it is code a leaf owns and a builder can run`;
  const script = shellScript(program, words);
  if (script === undefined) return diffCommandProblem(command);
  return isRunnerChain(script)
    ? undefined
    : `test_command runs a shell script (${program} -c); only test runner commands joined by && are allowed there; put any other check in a test file`;
};
