import { describe, expect, it } from "vitest";

import type { Bisection } from "./inventionBisect.js";
import { bisectRunLines, bisectVerdictLine } from "./inventionBisectReport.js";

/** Forty items: point 37 names `src/regalloc.c`, point 36 `src/f36.c`, and points past 40 name none. */
const items = Array.from({ length: 40 }, (_, index) =>
  index + 1 === 37 ? "src/regalloc.c" : `src/f${index + 1}.c`,
);

const search = (
  end: Bisection["end"],
  good: number,
  bad: number,
  runs: Bisection["runs"],
): Bisection => ({ end, good, bad, runs });

describe("bisectRunLines", () => {
  it("writes one line per run, counted from one, with no items", () => {
    const found = search("found", 36, 37, [
      { point: 0, verdict: "good" },
      { point: 100, verdict: "bad" },
      { point: 50, verdict: "bad" },
      { point: 37, verdict: "bad" },
      { point: 36, verdict: "good" },
    ]);
    expect(bisectRunLines(found, null)).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 50 bad",
      "run 4: 37 bad",
      "run 5: 36 good",
    ]);
  });

  it("names the item of a point that has one, and none for a point past the end", () => {
    const found = search("found", 36, 37, [
      { point: 0, verdict: "good" },
      { point: 100, verdict: "bad" },
      { point: 37, verdict: "bad" },
      { point: 36, verdict: "good" },
    ]);
    expect(bisectRunLines(found, items)).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 37 (src/regalloc.c) bad",
      "run 4: 36 (src/f36.c) good",
    ]);
    expect(bisectRunLines(found, [])).toEqual([
      "run 1: 0 good",
      "run 2: 100 bad",
      "run 3: 37 bad",
      "run 4: 36 good",
    ]);
  });

  it("writes no line for a search that probed nothing", () => {
    expect(bisectRunLines(search("found", 0, 1, []), items)).toEqual([]);
  });
});

describe("bisectVerdictLine", () => {
  it("names the first bad point and the last good one when it found them", () => {
    const found = search("found", 36, 37, [
      { point: 0, verdict: "good" },
      { point: 37, verdict: "bad" },
      { point: 36, verdict: "good" },
    ]);
    expect(bisectVerdictLine(found, null)).toBe(
      "first bad: 37; last good: 36; 3 runs",
    );
    expect(bisectVerdictLine(found, items)).toBe(
      "first bad: 37 (src/regalloc.c); last good: 36 (src/f36.c); 3 runs",
    );
  });

  it("names the points that could not be tested when it ended between", () => {
    const between = search("between", 4, 7, [
      { point: 4, verdict: "good" },
      { point: 7, verdict: "bad" },
      { point: 5, verdict: "skip" },
      { point: 6, verdict: "skip" },
    ]);
    expect(bisectVerdictLine(between, null)).toBe(
      "first bad is one of 5 to 7: the points between the last good 4 and the first known bad 7 could not be tested; 4 runs",
    );
    expect(bisectVerdictLine(between, items)).toBe(
      "first bad is one of 5 to 7: the points between the last good 4 (src/f4.c) and the first known bad 7 (src/f7.c) could not be tested; 4 runs",
    );
  });

  it("says where the test fails when the good end does not hold", () => {
    const failed = search("good_end_fails", 0, 100, [
      { point: 0, verdict: "bad" },
    ]);
    expect(bisectVerdictLine(failed, null)).toBe(
      "nothing to search: the test fails at the good end 0, where it must pass",
    );
    // Point 0 names no item, with items or without.
    expect(bisectVerdictLine(failed, items)).toBe(
      "nothing to search: the test fails at the good end 0, where it must pass",
    );
  });

  it("says where the test passes when the bad end does not hold", () => {
    const passed = search("bad_end_passes", 0, 37, [
      { point: 0, verdict: "good" },
      { point: 37, verdict: "good" },
    ]);
    expect(bisectVerdictLine(passed, null)).toBe(
      "nothing to search: the test passes at the bad end 37, where it must fail",
    );
    expect(bisectVerdictLine(passed, items)).toBe(
      "nothing to search: the test passes at the bad end 37 (src/regalloc.c), where it must fail",
    );
  });

  it("names the end that could not be tested", () => {
    const skipped = search("end_untestable", 0, 37, [
      { point: 0, verdict: "good" },
      { point: 37, verdict: "skip" },
    ]);
    expect(bisectVerdictLine(skipped, null)).toBe(
      "nothing to search: the end 37 could not be tested",
    );
    expect(bisectVerdictLine(skipped, items)).toBe(
      "nothing to search: the end 37 (src/regalloc.c) could not be tested",
    );
    const goodEnd = search("end_untestable", 0, 37, [
      { point: 0, verdict: "skip" },
    ]);
    expect(bisectVerdictLine(goodEnd, items)).toBe(
      "nothing to search: the end 0 could not be tested",
    );
  });

  it("names the range it was left with when the runs ran out", () => {
    const stopped = search("budget", 25, 37, [
      { point: 0, verdict: "good" },
      { point: 37, verdict: "bad" },
      { point: 25, verdict: "good" },
    ]);
    expect(bisectVerdictLine(stopped, null)).toBe(
      "stopped after 3 runs: the first bad point is above 25 and at most 37",
    );
    expect(bisectVerdictLine(stopped, items)).toBe(
      "stopped after 3 runs: the first bad point is above 25 (src/f25.c) and at most 37 (src/regalloc.c)",
    );
  });
});
