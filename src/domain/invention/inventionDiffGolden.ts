import { err, ok, type Result } from "../result.js";
import { REPORT_MAX_MISMATCHES, type DiffRun } from "./inventionDiff.js";

/** Pure parts of golden mode of `invention-diff`: the subject is compared with expected files in place of an oracle. */

/** The suffix of the file that may hold a case's expected exit code: `X.exit` beside the corpus file `X`. */
export const GOLDEN_EXIT_SUFFIX = ".exit";
/**
 * The largest expected file accepted, in bytes; the runner stops a subject at the same number of
 * stdout bytes (`DIFF_STDOUT_LIMIT` in `src/cli/inventionDiffRunner.ts`; a test keeps them equal).
 */
export const GOLDEN_MAX_BYTES = 8 * 1024 * 1024;

const SUFFIX_MAX_LENGTH = 64;
const EXIT_CODE_MAX = 255;
const EXIT_CODE = /^\s*(\d{1,3})\s*$/u;
/** A suffix is added to a path as it is, so it holds nothing that names another folder or ends the path. */
const FORBIDDEN_IN_SUFFIX = ["/", "\\", "\u0000"];

const hasForbidden = (text: string): boolean =>
  /\s/u.test(text) || FORBIDDEN_IN_SUFFIX.some((mark) => text.includes(mark));

/**
 * A checked `--expected-ext` value: the suffix that, added to the path of a corpus file, names the
 * file with its expected stdout. It has 1 to 64 characters, no slash, no backslash, no NUL and no
 * white space, and it is not `.exit`, which names the exit code files.
 */
export const goldenSuffix = (text: string): Result<string, string> => {
  if (text.length < 1 || text.length > SUFFIX_MAX_LENGTH)
    return err(
      `--expected-ext must be 1 to ${SUFFIX_MAX_LENGTH} characters long`,
    );
  if (hasForbidden(text))
    return err(
      `--expected-ext ${JSON.stringify(text)} must hold no slash, no backslash, no NUL and no white space`,
    );
  if (text === GOLDEN_EXIT_SUFFIX)
    return err(
      `--expected-ext must not be ${GOLDEN_EXIT_SUFFIX}, the suffix of the exit code files`,
    );
  return ok(text);
};

/** The path of the file with the expected stdout of a corpus file: `corpus/a.src` and `.expected` give `corpus/a.src.expected`. */
export const expectedPath = (file: string, suffix: string): string =>
  `${file}${suffix}`;

/** The path of the file that may hold the expected exit code of a corpus file: `corpus/a.src.exit`. */
export const exitCodePath = (file: string): string =>
  `${file}${GOLDEN_EXIT_SUFFIX}`;

/**
 * The corpus files that are cases, in the order given. A file that ends in the suffix or in `.exit`
 * is a golden file and never a case, so a glob such as `corpus/*` works. The suffix is one that
 * `goldenSuffix` accepted.
 */
export const goldenCases = (
  files: readonly string[],
  suffix: string,
): string[] =>
  files.filter(
    (file) => !file.endsWith(suffix) && !file.endsWith(GOLDEN_EXIT_SUFFIX),
  );

/**
 * The exit code an exit code file holds: one to three decimal digits, at most 255, with white
 * space around them allowed; no sign and no hex. The error is the end of a sentence that starts
 * with the path of the file: `<path> must hold one exit code from 0 to 255`.
 */
export const parseExitCode = (text: string): Result<number, string> => {
  const digits = EXIT_CODE.exec(text)?.[1];
  if (digits !== undefined && Number(digits) <= EXIT_CODE_MAX)
    return ok(Number(digits));
  return err(`must hold one exit code from 0 to ${EXIT_CODE_MAX}`);
};

/** The run that expected files describe, so that `compareRuns(subjectRun, expectedRun(stdout, code))` is the golden comparison. */
export const expectedRun = (stdout: string, code: number): DiffRun => ({
  code,
  stdout,
  timedOut: false,
});

/** A case whose expected files cannot be used; `file` is the corpus file. */
export interface GoldenProblem {
  readonly file: string;
  readonly reason: string;
}

/**
 * The text printed when cases have no usable expected file, before any case runs: one line
 * `FAILED <file>: <reason>` for each of the first five problems (the lines IA quotes from a failed
 * test), then how many of all the cases have a problem.
 */
export const formatGoldenProblems = (
  problems: readonly GoldenProblem[],
  total: number,
): string =>
  [
    ...problems
      .slice(0, REPORT_MAX_MISMATCHES)
      .map(({ file, reason }) => `FAILED ${file}: ${reason}`),
    `${problems.length} of ${total} cases have no usable expected file; no case was run`,
  ].join("\n");
