import { describe, expect, it } from "vitest";

import {
  REPORT_MAX_MISMATCHES,
  describeMismatch,
  formatDiffReport,
  type DiffMismatch,
  type DiffReference,
} from "./inventionDiff.js";
import {
  classifyCases,
  type ExpectedFailure,
  type SuiteCase,
  type SuiteVerdicts,
} from "./inventionDiffExpectedFailures.js";
import {
  SUITE_INDEX_MAX,
  formatSuiteReport,
  type SuiteReportInput,
} from "./inventionDiffSuiteReport.js";
import { summaryLines } from "./inventionDiffSummary.js";
import { failureLines } from "./inventionFailureLines.js";

const REASON = "first difference at line 1";
const LIST = "known.txt";

/** The optional parts of a report. */
type Extra = Omit<SuiteReportInput, "verdicts" | "reference">;

const mismatch = (file: string): DiffMismatch => ({
  file,
  reason: REASON,
  subject: { code: 0, stdout: "S", timedOut: false },
  oracle: { code: 1, stdout: "O", timedOut: false },
});

const passing = (file: string): SuiteCase => ({ file, mismatch: null });

const failing = (file: string): SuiteCase => ({
  file,
  mismatch: mismatch(file),
});

const listed = (path: string, line: number): ExpectedFailure => ({
  path,
  reason: "not yet",
  line,
});

/** A run with no list: of `total` cases, the cases `f0.c`, `f1.c` and so on fail, `failed` of them. */
const run = (failed: number, total = failed): SuiteVerdicts => ({
  total,
  matched: total - failed,
  failures: Array.from({ length: failed }, (_, at) => mismatch(`f${at}.c`)),
  expectedFailures: [],
  unexpectedPasses: [],
  staleEntries: [],
});

/** The report of a run against an oracle, with the optional parts in `extra`. */
const report = (verdicts: SuiteVerdicts, extra: Extra = {}) =>
  formatSuiteReport({ verdicts, reference: "oracle", ...extra });

/** The block of a failing case as the differential runner prints it. */
const block = (file: string, reference: DiffReference = "oracle"): string =>
  describeMismatch(mismatch(file), reference);

const failedLine = (file: string): string => `FAILED ${file}: ${REASON}`;

/** The lines of a text that start with `start`. */
const linesWith = (text: string, start: string): string[] =>
  text.split("\n").filter((line) => line.startsWith(start));

describe("formatSuiteReport with none of the optional parts", () => {
  it("prints only the tally when every case matches", () => {
    const { text, ok } = report(run(0, 7));
    expect(text).toBe("7 of 7 cases match");
    expect(ok).toBe(true);
  });

  it("prints the block of a failing case and then the tally", () => {
    const { text, ok } = report(run(1, 3));
    expect(text).toBe(
      [
        "MISMATCH f0.c: first difference at line 1",
        "  subject exit 0, oracle exit 1",
        '  subject stdout: "S"',
        '  oracle stdout: "O"',
        "2 of 3 cases match",
      ].join("\n"),
    );
    expect(ok).toBe(false);
  });

  it("prints what formatDiffReport prints for up to five failing cases", () => {
    for (const failed of [0, 1, 2, 5]) {
      const verdicts = run(failed, 9);
      const plain = formatDiffReport(verdicts.failures, 9);
      expect(report(verdicts).text).toBe(plain);
    }
  });
});

describe("formatSuiteReport with more than five failing cases", () => {
  it("names the sixth failing case and those after it before the five blocks", () => {
    const verdicts = run(8, 10);
    const { text, ok } = report(verdicts);
    expect(text).toBe(
      [
        "FAILED f5.c: first difference at line 1",
        "FAILED f6.c: first difference at line 1",
        "FAILED f7.c: first difference at line 1",
        formatDiffReport(verdicts.failures, 10),
      ].join("\n"),
    );
    expect(linesWith(text, "MISMATCH ")).toHaveLength(REPORT_MAX_MISMATCHES);
    expect(ok).toBe(false);
  });

  it("names one case when six fail", () => {
    const verdicts = run(6);
    const plain = formatDiffReport(verdicts.failures, 6);
    expect(report(verdicts).text).toBe(`${failedLine("f5.c")}\n${plain}`);
  });

  it("names at most 200 cases and counts the rest", () => {
    const { text } = report(run(300));
    const named = linesWith(text, "FAILED ");
    expect(SUITE_INDEX_MAX).toBe(200);
    expect(named).toHaveLength(200);
    expect(named[0]).toBe(failedLine("f5.c"));
    expect(named[199]).toBe(failedLine("f204.c"));
    const lines = text.split("\n");
    expect(lines[200]).toBe("... and 95 more failing cases");
    expect(lines[201]).toBe(`MISMATCH f0.c: ${REASON}`);
    expect(lines.at(-1)).toBe("0 of 300 cases match");
  });

  it("counts nothing when the names reach the limit exactly", () => {
    const most = REPORT_MAX_MISMATCHES + SUITE_INDEX_MAX;
    const full = report(run(most)).text;
    expect(linesWith(full, "FAILED ")).toHaveLength(SUITE_INDEX_MAX);
    expect(full).not.toContain("more failing cases");
    const over = report(run(most + 1)).text;
    expect(linesWith(over, "FAILED ")).toHaveLength(SUITE_INDEX_MAX);
    expect(over).toContain("\n... and 1 more failing cases\nMISMATCH f0.c");
  });

  it("keeps the five blocks within the end of the output that IA keeps", () => {
    // IA keeps the last 4000 characters of a test's output (TAIL_CHARACTERS of
    // src/invention/InventionTestCommand.ts, which the domain may not import).
    const tail = report(run(300)).text.slice(-4000);
    for (let at = 0; at < REPORT_MAX_MISMATCHES; at += 1)
      expect(tail).toContain(block(`f${at}.c`));
  });

  it("starts each name with the word IA quotes from a failed test", () => {
    const quoted = failureLines(report(run(8, 10)).text).split("\n");
    const names = ["f5.c", "f6.c", "f7.c"].map(failedLine);
    expect(quoted.slice(0, 3)).toEqual(names);
  });
});

describe("formatSuiteReport in golden mode", () => {
  it("says expected in every block and never oracle", () => {
    const { text } = formatSuiteReport({
      verdicts: run(2, 4),
      reference: "expected",
    });
    expect(text).toBe(
      [
        "MISMATCH f0.c: first difference at line 1",
        "  subject exit 0, expected exit 1",
        '  subject stdout: "S"',
        '  expected stdout: "O"',
        block("f1.c", "expected"),
        "2 of 4 cases match",
      ].join("\n"),
    );
    expect(text).not.toContain("oracle");
  });
});

describe("formatSuiteReport with stage lines", () => {
  const lower = "  first failing stage: lower (exit codes differ)";
  const after = "  every stage matches; the fault is after stage emit";

  it("puts a stage line directly under its block and nowhere else", () => {
    const stageLines = new Map([
      ["f1.c", lower],
      ["f4.c", after],
    ]);
    expect(report(run(5, 6), { stageLines }).text).toBe(
      [
        block("f0.c"),
        block("f1.c"),
        lower,
        block("f2.c"),
        block("f3.c"),
        block("f4.c"),
        after,
        "1 of 6 cases match",
      ].join("\n"),
    );
  });

  it("prints no stage line for a case that has no block", () => {
    const stageLines = new Map([
      ["f5.c", lower],
      ["g.c", after],
    ]);
    const verdicts = run(6);
    const plain = report(verdicts).text;
    expect(report(verdicts, { stageLines }).text).toBe(plain);
  });
});

describe("formatSuiteReport with an expected-failures list", () => {
  it("prints an unexpected pass and a stale line, fails the run and still ends with the tally", () => {
    const cases = [passing("a.c"), passing("b.c")];
    const list = [listed("b.c", 1), listed("gone.c", 3)];
    const verdicts = classifyCases(cases, list);
    const { text, ok } = report(verdicts, { listPath: LIST });
    expect(text).toBe(
      [
        "UNEXPECTED PASS b.c: known.txt line 1 expects it to fail (not yet), but it matches; remove that line",
        "STALE gone.c: known.txt line 3 names no case of the corpus",
        "2 of 2 cases match",
      ].join("\n"),
    );
    expect(ok).toBe(false);
  });

  it("passes a run whose only mismatches are expected failures and counts them", () => {
    const cases = [passing("a.c"), failing("b.c"), failing("c.c")];
    const list = [listed("b.c", 1), listed("c.c", 2)];
    const verdicts = classifyCases(cases, list);
    const { text, ok } = report(verdicts, { listPath: LIST });
    expect(text).toBe("1 of 3 cases match, 2 expected failures");
    expect(ok).toBe(true);
  });

  it("counts one expected failure in the singular", () => {
    const cases = [passing("a.c"), failing("b.c")];
    const verdicts = classifyCases(cases, [listed("b.c", 1)]);
    const { text, ok } = report(verdicts, { listPath: LIST });
    expect(text).toBe("1 of 2 cases match, 1 expected failure");
    expect(ok).toBe(true);
  });

  it("gives a block to a failure and none to an expected failure", () => {
    const cases = [failing("a.c"), failing("b.c"), passing("c.c")];
    const verdicts = classifyCases(cases, [listed("b.c", 1)]);
    const { text, ok } = report(verdicts, { listPath: LIST });
    const tally = "1 of 3 cases match, 1 expected failure";
    expect(text).toBe(`${block("a.c")}\n${tally}`);
    expect(ok).toBe(false);
  });
});

describe("formatSuiteReport with a summary", () => {
  it("puts the summary lines just before the tally", () => {
    const summary = ["t: 1 of 2 cases match", "u: 3 of 3 cases match"];
    const { text } = report(run(1, 5), { summary });
    const parts = [block("f0.c"), ...summary, "4 of 5 cases match"];
    expect(text).toBe(parts.join("\n"));
  });

  it("prints nothing for a summary without lines", () => {
    const { text } = report(run(0, 2), { summary: [] });
    expect(text).toBe("2 of 2 cases match");
  });
});

describe("formatSuiteReport with every part", () => {
  const cases = [
    passing("t/a.c"),
    failing("t/b.c"),
    passing("t/c.c"),
    ...Array.from({ length: 7 }, (_, at) => failing(`u/${at}.c`)),
  ];
  const list = [listed("t/b.c", 1), listed("t/c.c", 2), listed("t/old.c", 3)];
  const verdicts = classifyCases(cases, list);
  const stage = "  first failing stage: lower (exit codes differ)";

  it("prints the names, the blocks, the list lines, the summary and the tally in that order", () => {
    const { text, ok } = formatSuiteReport({
      verdicts,
      reference: "expected",
      listPath: LIST,
      summary: summaryLines(cases, verdicts),
      stageLines: new Map([["u/1.c", stage]]),
    });
    expect(text).toBe(
      [
        "FAILED u/5.c: first difference at line 1",
        "FAILED u/6.c: first difference at line 1",
        block("u/0.c", "expected"),
        block("u/1.c", "expected"),
        stage,
        block("u/2.c", "expected"),
        block("u/3.c", "expected"),
        block("u/4.c", "expected"),
        "UNEXPECTED PASS t/c.c: known.txt line 2 expects it to fail (not yet), but it matches; remove that line",
        "STALE t/old.c: known.txt line 3 names no case of the corpus",
        "t: 2 of 3 cases match, 1 expected failure",
        "u: 0 of 7 cases match",
        "2 of 10 cases match, 1 expected failure",
      ].join("\n"),
    );
    expect(ok).toBe(false);
  });
});

describe("the tally of formatSuiteReport", () => {
  const TALLY = /^\d+ of \d+ cases match(?:, \d+ expected failures?)?$/u;

  it("is the last line of every report, with no line break after it", () => {
    const cases = [passing("a.c"), failing("b.c"), failing("c.c")];
    const list = [listed("a.c", 1), listed("b.c", 2), listed("z.c", 3)];
    const runs = [run(0, 4), run(3, 4), run(9), classifyCases(cases, list)];
    const extras: Extra[] = [
      {},
      { listPath: LIST },
      { summary: ["t: 0 of 1 cases match", "... and 41 more directories"] },
      { stageLines: new Map([["f0.c", "  no stage was run"]]) },
      { listPath: LIST, summary: ["t: 0 of 1 cases match"] },
    ];
    for (const verdicts of runs) {
      for (const extra of extras) {
        const { text } = report(verdicts, extra);
        const start = `${verdicts.matched} of ${verdicts.total} cases match`;
        const last = text.slice(text.lastIndexOf("\n") + 1);
        expect(last).toMatch(TALLY);
        expect(last.startsWith(start)).toBe(true);
      }
    }
  });
});
