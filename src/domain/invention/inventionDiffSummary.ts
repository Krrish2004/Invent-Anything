import type {
  SuiteCase,
  SuiteVerdicts,
} from "./inventionDiffExpectedFailures.js";

/** Pure parts of the summary of `invention-diff`: one line per directory of a large corpus. */

/** The most directories listed; a corpus with more lists only the directories in which some case does not match. */
export const SUMMARY_MAX_DIRECTORIES = 40;

interface DirectoryTally {
  readonly directory: string;
  readonly total: number;
  readonly matched: number;
  readonly expected: number;
}

/** The text before the last slash or backslash of a corpus file; a dot when it has neither. */
const directoryOf = (file: string): string => {
  const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  // A file directly under the root keeps the root as its directory, not an empty text.
  return cut < 0 ? "." : file.slice(0, Math.max(cut, 1));
};

/** The tally of each directory, in the order the directories first appear. */
const directoryTallies = (
  cases: readonly SuiteCase[],
  verdicts: SuiteVerdicts,
): DirectoryTally[] => {
  const expected = new Set(verdicts.expectedFailures.map(({ file }) => file));
  const tallies = new Map<string, DirectoryTally>();
  for (const { file, mismatch } of cases) {
    const directory = directoryOf(file);
    const before = tallies.get(directory);
    tallies.set(directory, {
      directory,
      total: (before?.total ?? 0) + 1,
      matched: (before?.matched ?? 0) + (mismatch === null ? 1 : 0),
      expected: (before?.expected ?? 0) + (expected.has(file) ? 1 : 0),
    });
  }
  return [...tallies.values()];
};

const lineOf = (tally: DirectoryTally): string => {
  const { directory, total, matched, expected } = tally;
  const line = `${directory}: ${matched} of ${total} cases match`;
  if (expected === 0) return line;
  const failures = expected === 1 ? "failure" : "failures";
  return `${line}, ${expected} expected ${failures}`;
};

/**
 * One line per directory of the corpus files, in the order the directories first appear (the cases
 * arrive sorted): `<directory>: <matched> of <total> cases match`, then `, <k> expected failures`
 * when the directory has some. A case is an expected failure when `verdicts.expectedFailures`
 * holds a mismatch with its file. With more than {@link SUMMARY_MAX_DIRECTORIES} directories, only
 * the directories in which some case does not match are listed, at most that many, and a last line
 * `... and <k> more directories` counts the directories left out.
 */
export const summaryLines = (
  cases: readonly SuiteCase[],
  verdicts: SuiteVerdicts,
): string[] => {
  const all = directoryTallies(cases, verdicts);
  if (all.length <= SUMMARY_MAX_DIRECTORIES) return all.map(lineOf);
  const failing = all.filter(({ total, matched }) => matched < total);
  const shown = failing.slice(0, SUMMARY_MAX_DIRECTORIES);
  const left = all.length - shown.length;
  return [...shown.map(lineOf), `... and ${left} more directories`];
};
