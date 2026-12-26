import {
  REPORT_MAX_MISMATCHES,
  describeMismatch,
  type DiffMismatch,
  type DiffReference,
} from "./inventionDiff.js";
import {
  expectedFailureLines,
  suitePasses,
  type SuiteVerdicts,
} from "./inventionDiffExpectedFailures.js";

/** Pure part of the suite report of `invention-diff`: the text of a run that uses golden files, an expected-failures list, a summary or stages. */

/** The most failing cases named by a `FAILED` line. The first five have a block and are not among them. */
export const SUITE_INDEX_MAX = 200;

/** A finished suite run and the optional parts of its report. */
export interface SuiteReportInput {
  readonly verdicts: SuiteVerdicts;
  /** The word for the run that each subject run is compared with: `expected` in golden mode. */
  readonly reference: DiffReference;
  /**
   * The expected-failures file as the user named it, when the run has one. A run without a list
   * has no unexpected pass and no stale entry (`classifyCases(cases, [])`), so nothing is printed
   * for them.
   */
  readonly listPath?: string;
  /** The lines of `summaryLines`, when the summary was asked for. */
  readonly summary?: readonly string[];
  /** The stage line of a failing corpus file, whole, as `stageLine` gives it; the key is the `file` of its mismatch. */
  readonly stageLines?: ReadonlyMap<string, string>;
}

const failedLine = ({ file, reason }: DiffMismatch): string =>
  `FAILED ${file}: ${reason}`;

/**
 * One line for each failing case after the first five, which have a block: at most
 * {@link SUITE_INDEX_MAX} lines, then how many more cases fail. So no failing case is hidden, and
 * a line that starts with `FAILED` is one that IA quotes from a failed test (`failureLines`).
 */
const indexLines = (failures: readonly DiffMismatch[]): string[] => {
  const rest = failures.slice(REPORT_MAX_MISMATCHES);
  const shown = rest.slice(0, SUITE_INDEX_MAX).map(failedLine);
  const more = rest.length - shown.length;
  return more > 0 ? [...shown, `... and ${more} more failing cases`] : shown;
};

/** The block of one failing case, with its stage line on the next line when it has one. */
const blockOf = (mismatch: DiffMismatch, input: SuiteReportInput): string => {
  const block = describeMismatch(mismatch, input.reference);
  const stage = input.stageLines?.get(mismatch.file);
  return stage === undefined ? block : `${block}\n${stage}`;
};

/** `<matched> of <total> cases match`, then the number of expected failures when there are some. */
const tallyLine = (verdicts: SuiteVerdicts): string => {
  const tally = `${verdicts.matched} of ${verdicts.total} cases match`;
  const count = verdicts.expectedFailures.length;
  if (count === 0) return tally;
  const noun = count === 1 ? "failure" : "failures";
  return `${tally}, ${count} expected ${noun}`;
};

/**
 * The text of a suite run and whether the run passes (`suitePasses`). The parts come in this
 * order, joined with newlines, and a part with no line is left out: with more than five failing
 * cases, a `FAILED <file>: <reason>` line for the sixth one on; the blocks of the first five
 * failing cases, each with its stage line under it; with a list, the lines for unexpected passes
 * and stale lines; the summary lines; and always last the tally, `<matched> of <total> cases
 * match`, followed by `, <k> expected failures` when the list expects some. Expected failures are
 * counted, not listed.
 *
 * The blocks come after the `FAILED` lines on purpose: IA keeps the end of a test's output (its
 * last 4000 characters), and the blocks are what a builder needs. Against an oracle, with at most
 * five failing cases and none of the optional parts, the text is the text of `formatDiffReport`,
 * byte for byte.
 */
export const formatSuiteReport = (
  input: SuiteReportInput,
): { readonly text: string; readonly ok: boolean } => {
  const { verdicts, listPath } = input;
  const detailed = verdicts.failures.slice(0, REPORT_MAX_MISMATCHES);
  const listLines =
    listPath === undefined ? [] : expectedFailureLines(verdicts, listPath);
  const lines = [
    ...indexLines(verdicts.failures),
    ...detailed.map((mismatch) => blockOf(mismatch, input)),
    ...listLines,
    ...(input.summary ?? []),
    tallyLine(verdicts),
  ];
  return { text: lines.join("\n"), ok: suitePasses(verdicts) };
};
