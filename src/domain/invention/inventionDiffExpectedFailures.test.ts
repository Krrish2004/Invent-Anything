import { describe, expect, it } from "vitest";

import type { DiffMismatch } from "./inventionDiff.js";
import {
  EXPECTED_FAILURE_LINES_MAX,
  classifyCases,
  expectedFailureLines,
  parseExpectedFailures,
  suitePasses,
  type ExpectedFailure,
  type SuiteCase,
  type SuiteVerdicts,
} from "./inventionDiffExpectedFailures.js";

const mismatch = (file: string): DiffMismatch => ({
  file,
  reason: "first difference at line 1",
  subject: { code: 0, stdout: "S", timedOut: false },
  oracle: { code: 0, stdout: "O", timedOut: false },
});

const passing = (file: string): SuiteCase => ({ file, mismatch: null });

const failing = (file: string): SuiteCase => ({
  file,
  mismatch: mismatch(file),
});

const listed = (
  path: string,
  line: number,
  reason = "not yet",
): ExpectedFailure => ({ path, reason, line });

/** The listed cases `t/0.c`, `t/1.c` and so on, the first on line 1 of the list. */
const listedCases = (count: number): ExpectedFailure[] =>
  Array.from({ length: count }, (_, at) => listed(`t/${at}.c`, at + 1));

const entries = (text: string): ExpectedFailure[] => {
  const result = parseExpectedFailures(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refusal = (text: string): string => {
  const result = parseExpectedFailures(text);
  return result.ok ? "accepted" : result.error;
};

/** A run whose only mismatch is listed. */
const inStep: SuiteVerdicts = {
  total: 2,
  matched: 1,
  failures: [],
  expectedFailures: [mismatch("b.c")],
  unexpectedPasses: [],
  staleEntries: [],
};

describe("parseExpectedFailures", () => {
  const firstLineIsMalformed = "line 1 must be <path>: <reason>";

  it("reads one case per line with its reason and its line number", () => {
    const text = "tests/a.c: no structs yet\ntests/b.c: no floats yet\n";
    expect(entries(text)).toEqual([
      { path: "tests/a.c", reason: "no structs yet", line: 1 },
      { path: "tests/b.c", reason: "no floats yet", line: 2 },
    ]);
  });

  it("skips blank lines and comments and still counts them", () => {
    const text = [
      "# cases the compiler cannot pass yet",
      "",
      "   ",
      "  # an indented comment: with a colon",
      "tests/a.c: no structs yet",
    ].join("\n");
    expect(entries(text)).toEqual([
      { path: "tests/a.c", reason: "no structs yet", line: 5 },
    ]);
    expect(entries("")).toEqual([]);
    expect(entries("# nothing is known to fail\n")).toEqual([]);
  });

  it("keeps the spaces of a path", () => {
    expect(entries("my tests/a b.c: no structs yet")).toEqual([
      { path: "my tests/a b.c", reason: "no structs yet", line: 1 },
    ]);
  });

  it("ends the path at the first colon that is followed by a space", () => {
    expect(entries("a.c: fails: see issue 12")).toEqual([
      { path: "a.c", reason: "fails: see issue 12", line: 1 },
    ]);
    expect(entries("C:\\suite\\a.c: no structs yet")).toEqual([
      { path: "C:\\suite\\a.c", reason: "no structs yet", line: 1 },
    ]);
  });

  it("drops a leading ./ from the path and nothing else", () => {
    const text =
      "./tests/a.c: one\n././b.c: two\n.hidden/c.c: three\n../d.c: four";
    const paths = entries(text).map(({ path }) => path);
    expect(paths).toEqual(["tests/a.c", "b.c", ".hidden/c.c", "../d.c"]);
  });

  it("lists a path that starts with # when ./ is written before it", () => {
    expect(entries("./#a.c: no structs yet")).toEqual([
      { path: "#a.c", reason: "no structs yet", line: 1 },
    ]);
  });

  it("drops white space around the path and the reason, a byte order mark and CRLF", () => {
    const text = [
      "\uFEFF  tests/a.c : no structs yet ",
      "\ttests/b.c:   no floats yet",
      "",
    ].join("\r\n");
    expect(entries(text)).toEqual([
      { path: "tests/a.c", reason: "no structs yet", line: 1 },
      { path: "tests/b.c", reason: "no floats yet", line: 2 },
    ]);
  });

  it("refuses a line with no colon that is followed by a space", () => {
    const text = "tests/a.c: no structs yet\n\ntests/b.c no floats yet\n";
    expect(refusal(text)).toBe("line 3 must be <path>: <reason>");
    expect(refusal("tests/a.c:no-space")).toBe(firstLineIsMalformed);
    expect(refusal("C:\\suite\\a.c")).toBe(firstLineIsMalformed);
  });

  it("refuses an empty reason", () => {
    for (const line of ["tests/a.c:", "tests/a.c: ", "tests/a.c: \t "])
      expect(refusal(line)).toBe(firstLineIsMalformed);
  });

  it("refuses an empty path", () => {
    for (const line of [": no structs yet", " : no structs yet", "./: no"])
      expect(refusal(line)).toBe(firstLineIsMalformed);
  });

  it("refuses the same path twice and names both lines", () => {
    const text = [
      "# known failures",
      "a.c: no structs yet",
      "b.c: no floats yet",
      "",
      "c.c: no unions yet",
      "",
      "./a.c: listed again",
    ].join("\n");
    expect(refusal(text)).toBe("line 7 lists a.c again (first on line 2)");
  });
});

describe("classifyCases", () => {
  const cases = [
    passing("a.c"),
    failing("b.c"),
    passing("c.c"),
    failing("d.c"),
    failing("e.c"),
  ];
  const list = [listed("e.c", 1), listed("c.c", 2), listed("z.c", 4)];
  const verdicts = classifyCases(cases, list);

  it("counts a listed case that fails as an expected failure", () => {
    expect(verdicts.expectedFailures).toEqual([mismatch("e.c")]);
  });

  it("counts a mismatch that the list does not name as a failure", () => {
    expect(verdicts.failures).toEqual([mismatch("b.c"), mismatch("d.c")]);
  });

  it("counts a listed case that matches as an unexpected pass", () => {
    expect(verdicts.unexpectedPasses).toEqual([listed("c.c", 2)]);
  });

  it("counts a listed path that is no case of the corpus as a stale entry", () => {
    expect(verdicts.staleEntries).toEqual([listed("z.c", 4)]);
  });

  it("counts every case whose runs match as matched, listed or not", () => {
    expect(verdicts.total).toBe(5);
    expect(verdicts.matched).toBe(2);
  });

  it("counts every mismatch as a failure when the list is empty", () => {
    expect(classifyCases(cases, [])).toEqual({
      total: 5,
      matched: 2,
      failures: [mismatch("b.c"), mismatch("d.c"), mismatch("e.c")],
      expectedFailures: [],
      unexpectedPasses: [],
      staleEntries: [],
    });
  });

  it("keeps corpus order for the cases and list order for the stale entries", () => {
    const corpus = [
      failing("b.c"),
      passing("c.c"),
      failing("d.c"),
      passing("e.c"),
    ];
    const reversed = [
      listed("z.c", 1),
      listed("e.c", 2),
      listed("d.c", 3),
      listed("c.c", 4),
      listed("b.c", 5),
      listed("y.c", 6),
    ];
    const sorted = classifyCases(corpus, reversed);
    const expected = sorted.expectedFailures.map(({ file }) => file);
    const passes = sorted.unexpectedPasses.map(({ path }) => path);
    const stale = sorted.staleEntries.map(({ path }) => path);
    expect(expected).toEqual(["b.c", "d.c"]);
    expect(passes).toEqual(["c.c", "e.c"]);
    expect(stale).toEqual(["z.c", "y.c"]);
    expect(sorted.failures).toEqual([]);
  });

  it("takes a path with a leading ./ and the path without it for one case", () => {
    const sorted = classifyCases(
      [failing("./a.c"), passing("b.c")],
      [listed("a.c", 1), listed("./b.c", 2), listed("./c.c", 3)],
    );
    expect(sorted.failures).toEqual([]);
    expect(sorted.expectedFailures).toEqual([mismatch("./a.c")]);
    expect(sorted.unexpectedPasses).toEqual([listed("./b.c", 2)]);
    expect(sorted.staleEntries).toEqual([listed("./c.c", 3)]);
  });
});

describe("suitePasses", () => {
  it("passes when the only mismatches are expected failures", () => {
    expect(suitePasses(inStep)).toBe(true);
  });

  it("fails on a mismatch that the list does not name", () => {
    const verdicts = { ...inStep, failures: [mismatch("c.c")] };
    expect(suitePasses(verdicts)).toBe(false);
  });

  it("fails on an unexpected pass", () => {
    const verdicts = { ...inStep, unexpectedPasses: [listed("a.c", 1)] };
    expect(suitePasses(verdicts)).toBe(false);
  });

  it("fails on a stale entry", () => {
    const verdicts = { ...inStep, staleEntries: [listed("z.c", 3)] };
    expect(suitePasses(verdicts)).toBe(false);
  });
});

describe("expectedFailureLines", () => {
  it("prints nothing when the list fits the corpus", () => {
    expect(expectedFailureLines(inStep, "known.txt")).toEqual([]);
  });

  it("prints the unexpected passes first and then the stale lines", () => {
    const verdicts = {
      ...inStep,
      unexpectedPasses: [listed("t/b.c", 5, "no floats yet")],
      staleEntries: [listed("t/gone.c", 2, "a typing error")],
    };
    expect(expectedFailureLines(verdicts, "suite/known.txt")).toEqual([
      "UNEXPECTED PASS t/b.c: suite/known.txt line 5 expects it to fail (no floats yet), but it matches; remove that line",
      "STALE t/gone.c: suite/known.txt line 2 names no case of the corpus",
    ]);
  });

  it("names the lines of a list that was read from text", () => {
    const text = "# known\na.c: no structs yet\n\ntypo.c: no floats yet\n";
    const verdicts = classifyCases([passing("a.c")], entries(text));
    expect(expectedFailureLines(verdicts, "known.txt")).toEqual([
      "UNEXPECTED PASS a.c: known.txt line 2 expects it to fail (no structs yet), but it matches; remove that line",
      "STALE typo.c: known.txt line 4 names no case of the corpus",
    ]);
  });

  it("prints every line of a kind up to the limit", () => {
    const verdicts = {
      ...inStep,
      unexpectedPasses: listedCases(EXPECTED_FAILURE_LINES_MAX),
      staleEntries: listedCases(EXPECTED_FAILURE_LINES_MAX),
    };
    const lines = expectedFailureLines(verdicts, "known.txt");
    expect(lines).toHaveLength(2 * EXPECTED_FAILURE_LINES_MAX);
    expect(lines.filter((line) => line.startsWith("... and"))).toEqual([]);
  });

  it("prints at most twenty unexpected passes and then how many more", () => {
    const verdicts = { ...inStep, unexpectedPasses: listedCases(23) };
    const lines = expectedFailureLines(verdicts, "known.txt");
    expect(lines).toHaveLength(EXPECTED_FAILURE_LINES_MAX + 1);
    expect(lines[19]).toBe(
      "UNEXPECTED PASS t/19.c: known.txt line 20 expects it to fail (not yet), but it matches; remove that line",
    );
    expect(lines[20]).toBe("... and 3 more unexpected passes");
  });

  it("prints at most twenty stale lines and then how many more", () => {
    const verdicts = { ...inStep, staleEntries: listedCases(21) };
    const lines = expectedFailureLines(verdicts, "known.txt");
    expect(lines).toHaveLength(EXPECTED_FAILURE_LINES_MAX + 1);
    expect(lines[19]).toBe(
      "STALE t/19.c: known.txt line 20 names no case of the corpus",
    );
    expect(lines[20]).toBe("... and 1 more stale lines");
  });

  it("cuts each kind on its own", () => {
    const verdicts = {
      ...inStep,
      unexpectedPasses: listedCases(22),
      staleEntries: listedCases(25),
    };
    const lines = expectedFailureLines(verdicts, "known.txt");
    expect(lines).toHaveLength(2 * EXPECTED_FAILURE_LINES_MAX + 2);
    expect(lines[20]).toBe("... and 2 more unexpected passes");
    expect(lines[21]).toBe(
      "STALE t/0.c: known.txt line 1 names no case of the corpus",
    );
    expect(lines[41]).toBe("... and 5 more stale lines");
  });
});
