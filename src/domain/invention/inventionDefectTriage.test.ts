import { describe, expect, it } from "vitest";

import { triageReport } from "./inventionDefectTriage.js";
import {
  compareRuns,
  formatDiffReport,
  type DiffMismatch,
  type DiffRun,
} from "./inventionDiff.js";
import type { SuiteVerdicts } from "./inventionDiffExpectedFailures.js";
import { stageLine } from "./inventionDiffStages.js";
import { formatSuiteReport } from "./inventionDiffSuiteReport.js";
import { failureLines } from "./inventionFailureLines.js";
import {
  formatFuzzReport,
  fuzzOutcome,
  generatorOutcome,
  type FuzzFailure,
} from "./inventionFuzz.js";

const run = (
  code: number | null,
  stdout: string,
  timedOut = false,
): DiffRun => ({ code, stdout, timedOut });

const PASS = run(0, "one\ntwo\n");
/** A run that differs from PASS in each way, under the kind the triage gives that way. */
const BAD = {
  output: run(0, "one\nTWO\n"),
  exit: run(3, "one\ntwo\n"),
  timeout: run(null, "", true),
};
type Kind = keyof typeof BAD;
const KINDS: readonly Kind[] = ["output", "exit", "timeout"];

/** The reason the differential runner gives for a kind; no reason is typed by hand. */
const reasonOf = (kind: Kind): string => compareRuns(BAD[kind], PASS) ?? "";

const failing = (file: string, kind: Kind = "output"): DiffMismatch => ({
  file,
  reason: reasonOf(kind),
  subject: BAD[kind],
  oracle: PASS,
});

/** What the triage gives for `failing(file, kind)`. */
const triaged = (file: string, kind: Kind = "output") => ({
  case: file,
  kind,
  reason: reasonOf(kind),
});

/** `count` failing cases `t/f0.c`, `t/f1.c` and so on; the kinds take turns. */
const failures = (count: number): DiffMismatch[] =>
  Array.from({ length: count }, (_, at) =>
    failing(`t/f${at}.c`, KINDS[at % KINDS.length]),
  );

const verdictsOf = (
  failed: readonly DiffMismatch[],
  total: number,
  expected: readonly DiffMismatch[] = [],
): SuiteVerdicts => ({
  total,
  matched: total - failed.length - expected.length,
  failures: failed,
  expectedFailures: expected,
  unexpectedPasses: [],
  staleEntries: [],
});

/** The text of a suite run against an oracle. */
const suiteText = (
  failed: readonly DiffMismatch[],
  total = failed.length,
  stageLines?: ReadonlyMap<string, string>,
): string =>
  formatSuiteReport({
    verdicts: verdictsOf(failed, total),
    reference: "oracle",
    ...(stageLines !== undefined && { stageLines }),
  }).text;

describe("triageReport on a suite report", () => {
  it("reads the FAILED lines and the five blocks of a run with eight failing cases", () => {
    const report = triageReport(suiteText(failures(8), 10));
    expect(report.cases).toEqual([
      triaged("t/f5.c", "timeout"),
      triaged("t/f6.c", "output"),
      triaged("t/f7.c", "exit"),
      triaged("t/f0.c", "output"),
      triaged("t/f1.c", "exit"),
      triaged("t/f2.c", "timeout"),
      triaged("t/f3.c", "output"),
      triaged("t/f4.c", "exit"),
    ]);
    expect(report.complete).toBe(true);
    expect(report.finder).toBe("diff");
  });

  it("reads the stage under a block, and none where every stage matches", () => {
    const parse = { name: "parse", reason: null };
    const lower = { name: "lower", reason: reasonOf("exit") };
    const stageLines = new Map([
      ["t/f1.c", stageLine([parse, lower])],
      ["t/f2.c", stageLine([parse])],
    ]);
    const { cases } = triageReport(suiteText(failures(3), 3, stageLines));
    expect(cases).toEqual([
      triaged("t/f0.c", "output"),
      { ...triaged("t/f1.c", "exit"), stage: "lower" },
      triaged("t/f2.c", "timeout"),
    ]);
  });

  it("takes a path that holds a colon and a space, in a block and in a FAILED line", () => {
    const folder = failing("dir: a/b: c.c", "exit");
    const odd = failing("odd: timed out", "exit");
    const drive = failing("C:\\suite\\x y.c", "exit");
    const text = suiteText([folder, ...failures(4), odd, drive]);
    expect(triageReport(text).cases).toEqual([
      triaged("odd: timed out", "exit"),
      triaged("C:\\suite\\x y.c", "exit"),
      triaged("dir: a/b: c.c", "exit"),
      triaged("t/f0.c", "output"),
      triaged("t/f1.c", "exit"),
      triaged("t/f2.c", "timeout"),
      triaged("t/f3.c", "output"),
    ]);
  });

  it("does not count an expected failure as a failing case", () => {
    const expected = [failing("t/known.c")];
    const verdicts = verdictsOf([failing("t/a.c")], 4, expected);
    const { text } = formatSuiteReport({ verdicts, reference: "expected" });
    expect(text).toContain("2 of 4 cases match, 1 expected failure");
    expect(triageReport(text)).toEqual({
      cases: [triaged("t/a.c")],
      complete: true,
      finder: "diff",
    });
  });

  it("names no case for a run in which every case matches", () => {
    expect(triageReport(suiteText([], 7))).toEqual({
      cases: [],
      complete: true,
      finder: "diff",
    });
  });
});

describe("triageReport on a text that does not name every failing case", () => {
  it("is not complete when the report says that it leaves cases out", () => {
    const full = triageReport(suiteText(failures(205)));
    const over = triageReport(suiteText(failures(206)));
    expect(full.cases).toHaveLength(205);
    expect(full.complete).toBe(true);
    expect(over.cases).toHaveLength(205);
    expect(over.complete).toBe(false);
  });

  it("is not complete without a tally line", () => {
    const lines = suiteText(failures(2), 5).split("\n");
    const cut = triageReport(lines.slice(0, -1).join("\n"));
    expect(cut.cases).toHaveLength(2);
    expect(cut.complete).toBe(false);
    expect(triageReport("")).toEqual({ cases: [], complete: false });
  });

  it("is not complete for a plain run that prints five of eight failing cases", () => {
    const five = triageReport(formatDiffReport(failures(5), 9));
    const eight = triageReport(formatDiffReport(failures(8), 9));
    expect(five.cases).toHaveLength(5);
    expect(five.complete).toBe(true);
    expect(eight.cases).toHaveLength(5);
    expect(eight.complete).toBe(false);
  });

  it("is not complete when the start of the report is cut off", () => {
    const lines = suiteText(failures(8), 10).split("\n");
    const tail = triageReport(lines.slice(2).join("\n"));
    expect(tail.cases).toHaveLength(6);
    expect(tail.complete).toBe(false);
  });

  it("reads the cases in the reason of a failed rebuild, which is never complete", () => {
    const quoted = failureLines(suiteText(failures(8), 10));
    const reason = `Node 1.1's rebuild ran and its tests failed: ${quoted}`;
    const { cases, complete, finder } = triageReport(reason);
    expect(cases.slice(0, 3)).toEqual([
      triaged("t/f5.c", "timeout"),
      triaged("t/f6.c", "output"),
      triaged("t/f7.c", "exit"),
    ]);
    expect(complete).toBe(false);
    expect(finder).toBe("diff");
  });

  it("names no case for a headline it cannot read, and is not complete then", () => {
    const report = suiteText(failures(1), 3);
    const pytest = "FAILED tests/test_x.py::test_y - AssertionError: 1 != 2";
    const cutLine = "FAILED t/long.c: first differ";
    expect(triageReport(report).complete).toBe(true);
    for (const line of [pytest, cutLine]) {
      const { cases, complete } = triageReport(`${line}\n${report}`);
      expect(cases).toEqual([triaged("t/f0.c")]);
      expect(complete).toBe(false);
    }
  });

  it("gives no finder to a text that is no report", () => {
    const text = "make: *** [Makefile:12: test] Error 1\n  input: x";
    expect(triageReport(text)).toEqual({ cases: [], complete: false });
  });
});

describe("triageReport on a case that is named twice", () => {
  it("keeps the first headline and adds the stage that a later block gives", () => {
    const index = suiteText([...failures(5), failing("t/x.c", "timeout")]);
    const stage = stageLine([{ name: "emit", reason: reasonOf("exit") }]);
    const stageLines = new Map([["t/x.c", stage]]);
    const block = suiteText([failing("t/x.c", "exit")], 1, stageLines);
    const { cases, complete } = triageReport(`${index}\n${block}`);
    const first = { ...triaged("t/x.c", "timeout"), stage: "emit" };
    expect(cases).toHaveLength(6);
    expect(cases[0]).toEqual(first);
    // Two tallies count seven failing cases and the text names six.
    expect(complete).toBe(false);
  });
});

describe("triageReport on a fuzz report", () => {
  const failed = (
    seed: number,
    subject: DiffRun,
    oracle: DiffRun,
  ): FuzzFailure["outcome"] => {
    const outcome = fuzzOutcome(seed, subject, oracle);
    if (outcome.kind === "match") throw new Error(`seed ${seed} matches`);
    return outcome;
  };
  const both = failed(7, run(1, "a"), run(0, "b"));
  const slow = failed(9, BAD.timeout, PASS);
  const generator = generatorOutcome(8, run(2, ""));
  const saved = "corpus/regressions/seed-7.c";
  const reduced = "corpus/regressions/seed-7.min.c";

  it("reads mismatches with their saved inputs and a generator failure", () => {
    if (generator === null) throw new Error("the generator run passes");
    const report = formatFuzzReport(
      [
        { outcome: both, input: saved, reduced },
        { outcome: generator },
        { outcome: slow, input: "corpus/regressions/seed-9.c" },
      ],
      10,
    );
    expect(triageReport(report)).toEqual({
      cases: [
        {
          case: "seed 7",
          kind: "exit",
          reason: both.reason,
          input: saved,
          reduced,
        },
        { case: "seed 8", kind: "generator", reason: generator.reason },
        {
          case: "seed 9",
          kind: "timeout",
          reason: slow.reason,
          input: "corpus/regressions/seed-9.c",
        },
      ],
      complete: true,
      finder: "fuzz",
    });
  });

  it("is not complete when more seeds fail than the report prints", () => {
    const five = [1, 2, 3, 4, 5].map((seed) => ({
      outcome: failed(seed, BAD.output, PASS),
    }));
    const all = triageReport(formatFuzzReport(five, 10));
    const some = triageReport(formatFuzzReport(five, 10, 6));
    expect(all.cases.map((each) => each.case)).toEqual([
      "seed 1",
      "seed 2",
      "seed 3",
      "seed 4",
      "seed 5",
    ]);
    expect(all.complete).toBe(true);
    expect(some.cases).toHaveLength(5);
    expect(some.complete).toBe(false);
  });

  it("is not complete for a run that stopped before its last seed", () => {
    const report = formatFuzzReport([{ outcome: slow }], 4);
    // What `invention-fuzz` prints after the report of a run that it stopped.
    const stopped = "stopped after 1 failing seed; 96 seeds did not run";
    expect(triageReport(report).complete).toBe(true);
    expect(triageReport(`${report}\n${stopped}`).complete).toBe(false);
  });

  it("knows the fuzzer by a seed when the tally is cut off", () => {
    const [headline] = formatFuzzReport([{ outcome: slow }], 4).split("\n");
    expect(triageReport(headline ?? "")).toEqual({
      cases: [{ case: "seed 9", kind: "timeout", reason: slow.reason }],
      complete: false,
      finder: "fuzz",
    });
  });
});
