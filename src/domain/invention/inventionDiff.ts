/** Pure parts of `invention-diff`: comparing a subject run with an oracle run and reporting mismatches. */

export const REPORT_CUT = 400;
export const REPORT_MAX_MISMATCHES = 5;

export interface DiffRun {
  /** Exit code; null when the process was killed (timeout) or had no code. */
  readonly code: number | null;
  readonly stdout: string;
  readonly timedOut: boolean;
}

export interface DiffMismatch {
  readonly file: string;
  readonly reason: string;
  readonly subject: DiffRun;
  /** The oracle's run; in golden mode, the run the expected files describe. */
  readonly oracle: DiffRun;
}

/** What the subject is compared with: an oracle's run, or the run that expected files describe (golden mode). */
export type DiffReference = "oracle" | "expected";

const normalized = (text: string): string => text.trimEnd();

/** The 1-based number of the first line where two texts differ (a missing line differs). */
export const firstDifferenceLine = (left: string, right: string): number => {
  const a = left.split("\n");
  const b = right.split("\n");
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1)
    if (a[index] !== b[index]) return index + 1;
  return length;
};

/** Why two runs differ, or null when they match (exit codes and stdout equal up to trailing whitespace). */
export const compareRuns = (
  subject: DiffRun,
  oracle: DiffRun,
): string | null => {
  if (subject.timedOut || oracle.timedOut) return "timed out";
  if (subject.code !== oracle.code) return "exit codes differ";
  const left = normalized(subject.stdout);
  const right = normalized(oracle.stdout);
  if (left === right) return null;
  return `first difference at line ${firstDifferenceLine(left, right)}`;
};

const exitOf = (run: DiffRun): string =>
  run.timedOut ? "timed out" : `exit ${run.code ?? "none"}`;

const cut = (text: string): string =>
  text.length > REPORT_CUT ? text.slice(0, REPORT_CUT) : text;

/**
 * The four report lines of one mismatch. `reference` is the word printed for the run in
 * `mismatch.oracle`. It is an optional second parameter, so never pass this function to `map`
 * as it is: `map` would give the index as the reference.
 */
export const describeMismatch = (
  mismatch: DiffMismatch,
  reference: DiffReference = "oracle",
): string =>
  [
    `MISMATCH ${mismatch.file}: ${mismatch.reason}`,
    `  subject ${exitOf(mismatch.subject)}, ${reference} ${exitOf(mismatch.oracle)}`,
    `  subject stdout: ${JSON.stringify(cut(mismatch.subject.stdout))}`,
    `  ${reference} stdout: ${JSON.stringify(cut(mismatch.oracle.stdout))}`,
  ].join("\n");

/** The failure report: up to five mismatches, then `M of N cases match`. */
export const formatDiffReport = (
  mismatches: readonly DiffMismatch[],
  total: number,
): string =>
  [
    ...mismatches
      .slice(0, REPORT_MAX_MISMATCHES)
      .map((mismatch) => describeMismatch(mismatch)),
    `${total - mismatches.length} of ${total} cases match`,
  ].join("\n");
