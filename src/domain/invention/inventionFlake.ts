import type { AnalysisError } from "../analysisErrorBase.js";
import { AnalysisInputError } from "../analysisErrorCore.js";
import { err, ok, type Result } from "../result.js";
import { bootTestFilesOfCommand } from "./inventionBootTestCommand.js";

/** The `observed.fault` a refusal carries when the test command passed and failed on unchanged files. */
export const FLAKY_TEST = "flaky_test";

/** The most passes in a row a repeat file may ask for. */
const MAX_PASSES = 20;
/** Characters of a command, and of a refused line, that a message quotes. */
const COMMAND_CUT = 300;
const QUOTE_CUT = 80;
/** The programs that run a line of commands given as one word. */
const SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "dash", "zsh"]);
/** What ends one command of a shell line. */
const COMMAND_END = /&&|\|\||[;|\n]/u;
const GAPS = /\s+/u;
/** The last word of the boot harness command, `ia invention-boot`. */
const BOOT_HARNESS = "invention-boot";
const EXPECT_SUFFIX = /\.expect$/u;
const WHOLE = /^\d{1,9}$/u;

/** The input issue that marks a refusal as "the test is flaky": no builder attempt can fix it by a rerun, so none is counted. */
export const flakyIssue = {
  path: ["test_command"],
  reason: "invalid_value",
  observed: { fault: FLAKY_TEST },
} as const;

/** How often a test command must pass before it is recorded, and how often a failing one is run again. */
export interface RepeatPolicy {
  /** Passes in a row that give the verdict pass; anything under 1 counts as 1. */
  readonly passes: number;
  /** Further runs after a first failure; anything under 0 counts as 0. */
  readonly retries: number;
}

/** The whole number of at least `least` in a setting; a value that is no finite number counts as `least`. */
const atLeast = (value: number, least: number): number =>
  Number.isFinite(value) ? Math.max(least, Math.floor(value)) : least;

/**
 * The verdict on the runs of one test command so far, on unchanged files; true is a passing run.
 * `flaky` as soon as the history holds a pass and a failure, whatever the policy. `pass` after
 * `policy.passes` passes. `fail` after `1 + policy.retries` failures with no pass. Else `again`:
 * run it once more. An empty history is always `again`, so no verdict is given without a run.
 */
export const repeatVerdict = (
  history: readonly boolean[],
  policy: RepeatPolicy,
): "again" | "pass" | "fail" | "flaky" => {
  const passes = history.filter((passed) => passed).length;
  const failures = history.length - passes;
  if (passes > 0 && failures > 0) return "flaky";
  if (passes >= atLeast(policy.passes, 1)) return "pass";
  if (failures > atLeast(policy.retries, 0)) return "fail";
  return "again";
};

/** True when the words run make with the goal `boot` after it, or hold a word that ends in `invention-boot`. */
const boots = (words: readonly string[]): boolean => {
  const make = words.indexOf("make");
  return (
    (make >= 0 && words.includes("boot", make + 1)) ||
    words.some((word) => word.endsWith(BOOT_HARNESS))
  );
};

/**
 * True for a command that boots a kernel in QEMU, where timing decides more than in a host test:
 * `make boot` with or without `TEST=` (also `make -C k boot`), a shell line (`sh -c`) in which one
 * command does so, and a command that names the boot harness (a word that ends in
 * `invention-boot`). The words are read as written: a `make` given by its path is not seen, and a
 * make option whose value is the word `boot` counts as the goal, which only costs repeated runs.
 */
export const isBootCommand = (command: readonly string[]): boolean => {
  if (boots(command)) return true;
  const [first = "", ...rest] = command;
  if (!SHELLS.has(first.slice(first.lastIndexOf("/") + 1))) return false;
  return rest.some((script) =>
    script.split(COMMAND_END).some((step) => boots(step.trim().split(GAPS))),
  );
};

/**
 * The repeat policy of a test command: a boot command needs `repeatFile` passes in a row (the
 * number of its `tests/boot_<name>.repeat`), else `settings.bootRepeat`; any other command needs
 * one pass. A failing command of either kind is run again `settings.retries` times.
 */
export const repeatPolicyFor = (
  command: readonly string[],
  settings: { readonly bootRepeat: number; readonly retries: number },
  repeatFile?: number,
): RepeatPolicy => ({
  passes: isBootCommand(command) ? (repeatFile ?? settings.bootRepeat) : 1,
  retries: settings.retries,
});

/**
 * The repeat file of the one boot test a command runs: `tests/boot_<name>.repeat` for
 * `make boot TEST=<name>` and `tests/boot_kernel.repeat` for plain `make boot`, beside the expect
 * file. Undefined for any other command; a chain of several boot tests has no file of its own.
 */
export const repeatFileOf = (command: readonly string[]): string | undefined =>
  bootTestFilesOfCommand(command)
    .find((file) => EXPECT_SUFFIX.test(file))
    ?.replace(EXPECT_SUFFIX, ".repeat");

/**
 * Parse a repeat file (`tests/boot_<name>.repeat`): the passes in a row its boot test needs, one
 * whole number from 1 to 20 on a line of its own. Blank lines and lines starting with `#` are
 * skipped. `file` is the name the file is reported under: an error reads `file:line: message`.
 */
export const parseRepeatFile = (
  text: string,
  file: string,
): Result<number, string> => {
  let found: { readonly passes: number; readonly line: number } | undefined;
  for (const [index, raw] of text.split("\n").entries()) {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) continue;
    const line = index + 1;
    const passes = WHOLE.test(content) ? Number(content) : 0;
    if (passes < 1 || passes > MAX_PASSES)
      return err(
        `${file}:${line}: expected one whole number from 1 to ${MAX_PASSES}, the passes in a row this boot test needs, but the line is ${JSON.stringify(content.slice(0, QUOTE_CUT))}`,
      );
    if (found !== undefined)
      return err(
        `${file}:${line}: the number is given twice (first on line ${found.line})`,
      );
    found = { passes, line };
  }
  return found === undefined
    ? err(
        `${file}: no number found: write one whole number from 1 to ${MAX_PASSES}`,
      )
    : ok(found.passes);
};

/** What a flaky refusal says: how many of the runs passed, the command (its first 300 characters), and that a rerun is no fix. */
export const flakyMessage = (
  command: readonly string[],
  history: readonly boolean[],
): string => {
  const passes = history.filter((passed) => passed).length;
  const words = command.join(" ");
  const shown =
    words.length > COMMAND_CUT ? `${words.slice(0, COMMAND_CUT)}...` : words;
  return `The test command passed ${passes} of ${history.length} runs on unchanged files, so it is flaky and IA recorded nothing: ${shown}. Find the race or the timing assumption; a rerun is not a fix.`;
};

/** True for the refusal of a flaky test; read from the structured issue, never from the English text. */
export const isFlakyRefusal = (error: AnalysisError): boolean =>
  error instanceof AnalysisInputError &&
  error.issues.some((issue) => {
    const seen = issue.observed;
    return (
      typeof seen === "object" &&
      seen !== null &&
      (seen as { fault?: unknown }).fault === FLAKY_TEST
    );
  });
