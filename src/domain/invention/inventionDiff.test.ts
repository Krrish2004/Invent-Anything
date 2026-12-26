import { describe, expect, it } from "vitest";

import {
  REPORT_CUT,
  compareRuns,
  describeMismatch,
  firstDifferenceLine,
  formatDiffReport,
  type DiffMismatch,
} from "./inventionDiff.js";

const run = (code: number | null, stdout: string, timedOut = false) => ({
  code,
  stdout,
  timedOut,
});

describe("compareRuns", () => {
  it("matches identical exit code and stdout", () => {
    expect(compareRuns(run(0, "a\nb\n"), run(0, "a\nb\n"))).toBeNull();
  });

  it("ignores trailing whitespace at the end of the whole output only", () => {
    expect(compareRuns(run(0, "a\nb"), run(0, "a\nb \n\n"))).toBeNull();
    expect(compareRuns(run(0, "a \nb"), run(0, "a\nb"))).not.toBeNull();
  });

  it("reports a different exit code", () => {
    expect(compareRuns(run(0, "x"), run(1, "x"))).toBe("exit codes differ");
  });

  it("reports a timeout as a mismatch", () => {
    expect(compareRuns(run(null, "", true), run(0, ""))).toBe("timed out");
    expect(compareRuns(run(0, ""), run(null, "", true))).toBe("timed out");
  });

  it("reports the first differing line of stdout", () => {
    expect(compareRuns(run(0, "a\nb\nc"), run(0, "a\nb\nX"))).toBe(
      "first difference at line 3",
    );
  });
});

describe("firstDifferenceLine", () => {
  it("is 1-based and counts a missing line as a difference", () => {
    expect(firstDifferenceLine("a\nb", "a\nc")).toBe(2);
    expect(firstDifferenceLine("a", "a\nb")).toBe(2);
    expect(firstDifferenceLine("", "x")).toBe(1);
  });
});

describe("formatDiffReport", () => {
  const mismatch = (file: string, long = false): DiffMismatch => ({
    file,
    reason: "first difference at line 1",
    subject: run(0, long ? "s".repeat(1000) : "S"),
    oracle: run(1, long ? "o".repeat(1000) : "O"),
  });

  it("prints file, both exit codes, both outputs, the reason and the tally", () => {
    const text = formatDiffReport([mismatch("a.txt")], 3);
    expect(text).toContain("a.txt");
    expect(text).toContain("subject exit 0");
    expect(text).toContain("oracle exit 1");
    expect(text).toContain("first difference at line 1");
    expect(text.trimEnd().endsWith("2 of 3 cases match")).toBe(true);
  });

  it("cuts each output to 400 characters", () => {
    const text = formatDiffReport([mismatch("a.txt", true)], 1);
    expect(text).toContain("s".repeat(REPORT_CUT));
    expect(text).not.toContain("s".repeat(REPORT_CUT + 1));
    expect(text).not.toContain("o".repeat(REPORT_CUT + 1));
  });

  it("shows at most five mismatches but counts them all", () => {
    const all = Array.from({ length: 8 }, (_, i) => mismatch(`f${i}.txt`));
    const text = formatDiffReport(all, 10);
    expect(text).toContain("f4.txt");
    expect(text).not.toContain("f5.txt");
    expect(text.trimEnd().endsWith("2 of 10 cases match")).toBe(true);
  });

  it("shows a timeout as the exit code", () => {
    const text = formatDiffReport(
      [{ ...mismatch("t.txt"), subject: run(null, "", true) }],
      1,
    );
    expect(text).toContain("subject timed out");
  });
});

describe("describeMismatch", () => {
  const mismatch: DiffMismatch = {
    file: "corpus/a.src",
    reason: "exit codes differ",
    subject: run(1, "S"),
    oracle: run(0, "E"),
  };

  it("says expected and never oracle when the reference is the expected files", () => {
    const block = describeMismatch(mismatch, "expected");
    expect(block).toBe(
      [
        "MISMATCH corpus/a.src: exit codes differ",
        "  subject exit 1, expected exit 0",
        '  subject stdout: "S"',
        '  expected stdout: "E"',
      ].join("\n"),
    );
    expect(block).not.toContain("oracle");
  });

  it("prints what formatDiffReport prints before its tally line when no reference is given", () => {
    const block = describeMismatch(mismatch);
    expect(formatDiffReport([mismatch], 1)).toBe(
      `${block}\n0 of 1 cases match`,
    );
    expect(block).toBe(describeMismatch(mismatch, "oracle"));
    expect(block).not.toContain("expected");
  });

  it("keeps the oracle report byte for byte", () => {
    expect(formatDiffReport([mismatch], 3)).toBe(
      [
        "MISMATCH corpus/a.src: exit codes differ",
        "  subject exit 1, oracle exit 0",
        '  subject stdout: "S"',
        '  oracle stdout: "E"',
        "2 of 3 cases match",
      ].join("\n"),
    );
  });

  it("gives every block of a report the oracle wording, whatever its place", () => {
    const all = ["a", "b", "c"].map((file) => ({ ...mismatch, file }));
    expect(formatDiffReport(all, 3)).toBe(
      [
        ...all.map((one) => describeMismatch(one, "oracle")),
        "0 of 3 cases match",
      ].join("\n"),
    );
  });

  it("cuts the expected output as it cuts the oracle's and shows a timeout", () => {
    const block = describeMismatch(
      {
        ...mismatch,
        subject: run(null, "", true),
        oracle: run(0, "e".repeat(REPORT_CUT + 1)),
      },
      "expected",
    );
    expect(block).toContain("  subject timed out, expected exit 0");
    expect(block).toContain(`"${"e".repeat(REPORT_CUT)}"`);
    expect(block).not.toContain("e".repeat(REPORT_CUT + 1));
  });
});
