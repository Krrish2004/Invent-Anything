import { bisectItem, type Bisection } from "./inventionBisect.js";

/** Pure parts of the `invention-bisect` report: one line per run, and the last line that says what the search came to. */

/** A point as the report shows it: the number, then its item in brackets when the point names one. */
const label = (point: number, items: readonly string[] | null): string => {
  const item = bisectItem(items, point);
  return item === "" ? String(point) : `${point} (${item})`;
};

/** One line per run, in the order the runs were made: `run 3: 150 good`, or `run 3: 150 (src/regalloc.c) good` when the point names an item. */
export const bisectRunLines = (
  bisection: Bisection,
  items: readonly string[] | null,
): string[] =>
  bisection.runs.map(
    ({ point, verdict }, index) =>
      `run ${index + 1}: ${label(point, items)} ${verdict}`,
  );

/**
 * The last line of the report. A point that names no item is shown as its number alone; in the
 * lines that searched, the number of runs is shown as `N runs`. The `between` line gives the first
 * bad as the plain-number range `good + 1` to `bad`, while the last good and the first known bad
 * keep their item labels.
 */
export const bisectVerdictLine = (
  bisection: Bisection,
  items: readonly string[] | null,
): string => {
  const count = bisection.runs.length;
  const good = label(bisection.good, items);
  const bad = label(bisection.bad, items);
  const last = label(bisection.runs.at(-1)?.point ?? bisection.good, items);
  const lines: Record<Bisection["end"], string> = {
    found: `first bad: ${bad}; last good: ${good}; ${count} runs`,
    between: `first bad is one of ${bisection.good + 1} to ${bisection.bad}: the points between the last good ${good} and the first known bad ${bad} could not be tested; ${count} runs`,
    good_end_fails: `nothing to search: the test fails at the good end ${good}, where it must pass`,
    bad_end_passes: `nothing to search: the test passes at the bad end ${bad}, where it must fail`,
    end_untestable: `nothing to search: the end ${last} could not be tested`,
    budget: `stopped after ${count} runs: the first bad point is above ${good} and at most ${bad}`,
  };
  return lines[bisection.end];
};
