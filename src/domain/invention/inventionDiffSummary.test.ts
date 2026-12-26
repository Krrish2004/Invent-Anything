import { describe, expect, it } from "vitest";

import {
  classifyCases,
  type SuiteCase,
} from "./inventionDiffExpectedFailures.js";
import {
  SUMMARY_MAX_DIRECTORIES,
  summaryLines,
} from "./inventionDiffSummary.js";

const passing = (file: string): SuiteCase => ({ file, mismatch: null });

const failing = (file: string): SuiteCase => ({
  file,
  mismatch: {
    file,
    reason: "first difference at line 1",
    subject: { code: 0, stdout: "S", timedOut: false },
    oracle: { code: 0, stdout: "O", timedOut: false },
  },
});

/** The summary of a run whose expected-failures list names the paths in `known`. */
const summary = (
  cases: readonly SuiteCase[],
  known: readonly string[] = [],
): string[] => {
  const listed = known.map((path, index) => ({
    path,
    reason: "not yet",
    line: index + 1,
  }));
  return summaryLines(cases, classifyCases(cases, listed));
};

/**
 * Two cases in each of the directories `d00`, `d01` and so on: `a.c` matches, and `b.c` matches
 * unless the number of its directory is in `failed`.
 */
const spread = (count: number, failed: readonly number[]): SuiteCase[] => {
  const cases: SuiteCase[] = [];
  for (let at = 0; at < count; at += 1) {
    const directory = `d${String(at).padStart(2, "0")}`;
    const second = `${directory}/b.c`;
    cases.push(passing(`${directory}/a.c`));
    cases.push(failed.includes(at) ? failing(second) : passing(second));
  }
  return cases;
};

describe("summaryLines", () => {
  it("prints one line for one directory", () => {
    const cases = [passing("t/a.c"), failing("t/b.c"), passing("t/c.c")];
    expect(summary(cases)).toEqual(["t: 2 of 3 cases match"]);
  });

  it("prints nothing for no case", () => {
    expect(summary([])).toEqual([]);
  });

  it("puts files with no directory under a dot", () => {
    const cases = [passing("a.c"), failing("b.c")];
    expect(summary(cases)).toEqual([".: 1 of 2 cases match"]);
  });

  it("counts the expected failures of each directory", () => {
    const cases = [
      failing("x/a.c"),
      passing("x/b.c"),
      failing("y/a.c"),
      failing("y/b.c"),
      failing("y/c.c"),
      passing("z/a.c"),
    ];
    expect(summary(cases, ["x/a.c", "y/a.c", "y/b.c"])).toEqual([
      "x: 1 of 2 cases match, 1 expected failure",
      "y: 0 of 3 cases match, 2 expected failures",
      "z: 1 of 1 cases match",
    ]);
  });

  it("takes the text before the last slash or backslash as the directory", () => {
    const cases = [
      passing("suite/exprs/a.c"),
      passing("suite\\types\\b.c"),
      passing("/c.c"),
    ];
    expect(summary(cases)).toEqual([
      "suite/exprs: 1 of 1 cases match",
      "suite\\types: 1 of 1 cases match",
      "/: 1 of 1 cases match",
    ]);
  });

  it("keeps the order in which the directories first appear", () => {
    const cases = [passing("a/x.c"), failing("a/y/z.c"), passing("a/z.c")];
    expect(summary(cases)).toEqual([
      "a: 2 of 2 cases match",
      "a/y: 0 of 1 cases match",
    ]);
  });

  it("prints every directory up to the limit", () => {
    const lines = summary(spread(SUMMARY_MAX_DIRECTORIES, [7]));
    expect(lines).toHaveLength(SUMMARY_MAX_DIRECTORIES);
    expect(lines[0]).toBe("d00: 2 of 2 cases match");
    expect(lines[7]).toBe("d07: 1 of 2 cases match");
    expect(lines[39]).toBe("d39: 2 of 2 cases match");
  });

  it("prints only the directories with a case that does not match past the limit", () => {
    const cases = spread(45, [3, 20, 44]);
    expect(summary(cases, ["d20/b.c"])).toEqual([
      "d03: 1 of 2 cases match",
      "d20: 1 of 2 cases match, 1 expected failure",
      "d44: 1 of 2 cases match",
      "... and 42 more directories",
    ]);
  });

  it("prints at most the limit of directories and counts the rest", () => {
    const every = Array.from({ length: 50 }, (_, at) => at);
    const lines = summary(spread(50, every));
    expect(lines).toHaveLength(SUMMARY_MAX_DIRECTORIES + 1);
    expect(lines[0]).toBe("d00: 1 of 2 cases match");
    expect(lines[39]).toBe("d39: 1 of 2 cases match");
    expect(lines[40]).toBe("... and 10 more directories");
  });

  it("counts every directory as left out when all cases match past the limit", () => {
    expect(summary(spread(41, []))).toEqual(["... and 41 more directories"]);
  });
});
