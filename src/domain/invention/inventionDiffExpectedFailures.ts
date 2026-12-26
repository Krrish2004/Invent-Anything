import { err, ok, type Result } from "../result.js";
import type { DiffMismatch } from "./inventionDiff.js";

/** Pure parts of the expected-failures list of `invention-diff`: reading the list, sorting the cases of a run by it, and the lines for a list that no longer fits the corpus. */

/** The most lines printed for unexpected passes, and the most for stale lines. */
export const EXPECTED_FAILURE_LINES_MAX = 20;

const SEPARATOR = ": ";

/** One line of the list: a case that is known to fail, and why. */
export interface ExpectedFailure {
  /** The corpus path as the glob gives it, relative to the current directory, with no leading `./`. */
  readonly path: string;
  readonly reason: string;
  /** The 1-based number of the line in the list file. */
  readonly line: number;
}

/** One case of a run: a corpus file and how its runs differ. */
export interface SuiteCase {
  readonly file: string;
  /** Null when the runs match. */
  readonly mismatch: DiffMismatch | null;
}

/** The cases of a run, sorted by the list. */
export interface SuiteVerdicts {
  readonly total: number;
  /** The cases whose runs match, listed or not. */
  readonly matched: number;
  /** The mismatches of the cases that are not listed, in corpus order. They fail the run. */
  readonly failures: readonly DiffMismatch[];
  /** The mismatches of the listed cases, in corpus order. They do not fail the run. */
  readonly expectedFailures: readonly DiffMismatch[];
  /** The listed cases that match, in corpus order. They fail the run, so the list cannot rot. */
  readonly unexpectedPasses: readonly ExpectedFailure[];
  /** The listed paths that are no case of the corpus, in list order. They fail the run, so a typing error cannot hide a case. */
  readonly staleEntries: readonly ExpectedFailure[];
}

/** A path with no leading `./`, so that `./a.c` and `a.c` name one case. */
const plainPath = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

/** The entry of one line; null for a blank line and for a comment. */
const entryOf = (
  raw: string,
  line: number,
): Result<ExpectedFailure | null, string> => {
  const text = raw.trim();
  if (text === "" || text.startsWith("#")) return ok(null);
  const cut = text.indexOf(SEPARATOR);
  const path = cut < 0 ? "" : plainPath(text.slice(0, cut).trimEnd());
  if (path === "") return err(`line ${line} must be <path>: <reason>`);
  // The line is trimmed, so the text after the separator holds a character that is not white space.
  const reason = text.slice(cut + SEPARATOR.length).trimStart();
  return ok({ path, reason, line });
};

/**
 * Read the list: one case per line as `<path>: <reason>`. The path ends at the first colon that is
 * followed by a space, so a path may hold spaces and colons (`C:\suite\a.c`), and the reason is the
 * rest, which may hold colons too. White space around the path and around the reason is dropped, as
 * is a leading `./` of the path (write `./#a.c` for a path that starts with `#`). Blank lines and
 * lines whose first character that is not white space is `#` are skipped, and a line may end in
 * CRLF. A path is exact: there are no patterns. The error names the first bad line by its number: a
 * line of another shape (no colon and space, no path or no reason), or a path that an earlier line
 * lists.
 */
export const parseExpectedFailures = (
  text: string,
): Result<ExpectedFailure[], string> => {
  const byPath = new Map<string, ExpectedFailure>();
  for (const [index, raw] of text.split("\n").entries()) {
    const parsed = entryOf(raw, index + 1);
    if (!parsed.ok) return err(parsed.error);
    const entry = parsed.value;
    if (entry === null) continue;
    const first = byPath.get(entry.path);
    if (first !== undefined)
      return err(
        `line ${entry.line} lists ${entry.path} again (first on line ${first.line})`,
      );
    byPath.set(entry.path, entry);
  }
  return ok([...byPath.values()]);
};

/**
 * Sort the cases of a run by the list. A listed case still runs: when it fails it is an expected
 * failure, and when it matches it is an unexpected pass. A listed path that is no case of the
 * corpus is a stale entry. With an empty list every mismatch is a failure. A leading `./` counts
 * on neither side, so `./a.c` in the list names the case `a.c`.
 */
export const classifyCases = (
  cases: readonly SuiteCase[],
  listed: readonly ExpectedFailure[],
): SuiteVerdicts => {
  const entries = new Map(
    listed.map((entry) => [plainPath(entry.path), entry] as const),
  );
  const files = new Set(cases.map(({ file }) => plainPath(file)));
  const failures: DiffMismatch[] = [];
  const expectedFailures: DiffMismatch[] = [];
  const unexpectedPasses: ExpectedFailure[] = [];
  for (const { file, mismatch } of cases) {
    const entry = entries.get(plainPath(file));
    if (mismatch === null) {
      if (entry !== undefined) unexpectedPasses.push(entry);
    } else if (entry === undefined) {
      failures.push(mismatch);
    } else {
      expectedFailures.push(mismatch);
    }
  }
  return {
    total: cases.length,
    matched: cases.length - failures.length - expectedFailures.length,
    failures,
    expectedFailures,
    unexpectedPasses,
    staleEntries: listed.filter(({ path }) => !files.has(plainPath(path))),
  };
};

/** Whether the run passes: no failure, no unexpected pass and no stale entry. Expected failures do not count. */
export const suitePasses = (verdicts: SuiteVerdicts): boolean =>
  verdicts.failures.length === 0 &&
  verdicts.unexpectedPasses.length === 0 &&
  verdicts.staleEntries.length === 0;

const passLine = (entry: ExpectedFailure, listPath: string): string =>
  `UNEXPECTED PASS ${entry.path}: ${listPath} line ${entry.line} expects it to fail (${entry.reason}), but it matches; remove that line`;

const staleLine = (entry: ExpectedFailure, listPath: string): string =>
  `STALE ${entry.path}: ${listPath} line ${entry.line} names no case of the corpus`;

/** The first lines of one kind, then how many more there are. */
const capped = (lines: readonly string[], kind: string): string[] => {
  const more = lines.length - EXPECTED_FAILURE_LINES_MAX;
  const shown = lines.slice(0, EXPECTED_FAILURE_LINES_MAX);
  return more > 0 ? [...shown, `... and ${more} more ${kind}`] : shown;
};

/**
 * The lines for a list that no longer fits the corpus, empty when it fits: one line per unexpected
 * pass, then one line per stale entry, at most {@link EXPECTED_FAILURE_LINES_MAX} of each kind and
 * then how many more there are. `listPath` is the list file as the user named it.
 */
export const expectedFailureLines = (
  verdicts: SuiteVerdicts,
  listPath: string,
): string[] => {
  const { unexpectedPasses, staleEntries } = verdicts;
  const passes = unexpectedPasses.map((entry) => passLine(entry, listPath));
  const stale = staleEntries.map((entry) => staleLine(entry, listPath));
  return [
    ...capped(passes, "unexpected passes"),
    ...capped(stale, "stale lines"),
  ];
};
