import { describe, expect, it } from "vitest";

import { compareRuns } from "./inventionDiff.js";
import {
  GOLDEN_EXIT_SUFFIX,
  GOLDEN_MAX_BYTES,
  exitCodePath,
  expectedPath,
  expectedRun,
  formatGoldenProblems,
  goldenCases,
  goldenSuffix,
  parseExitCode,
  type GoldenProblem,
} from "./inventionDiffGolden.js";
import { failureLines } from "./inventionFailureLines.js";

const refusal = (text: string): string => {
  const result = goldenSuffix(text);
  return result.ok ? "accepted" : result.error;
};

const missing = (file: string): GoldenProblem => ({
  file,
  reason: `the expected file ${file}.expected is missing`,
});

describe("golden limits", () => {
  it("names the exit code files and accepts expected files up to 8 MiB", () => {
    expect(GOLDEN_EXIT_SUFFIX).toBe(".exit");
    expect(GOLDEN_MAX_BYTES).toBe(8_388_608);
  });
});

describe("goldenSuffix", () => {
  it("accepts a suffix of 1 to 64 characters", () => {
    const longest = `.${"e".repeat(63)}`;
    for (const text of [".expected", "x", ".out.txt", longest])
      expect(goldenSuffix(text)).toEqual({ ok: true, value: text });
  });

  it("refuses the empty suffix and one of 65 characters", () => {
    for (const text of ["", `.${"e".repeat(64)}`])
      expect(refusal(text)).toBe(
        "--expected-ext must be 1 to 64 characters long",
      );
  });

  it("refuses .exit, which names the exit code files", () => {
    expect(refusal(".exit")).toBe(
      "--expected-ext must not be .exit, the suffix of the exit code files",
    );
    expect(refusal(".exit.txt")).toBe("accepted");
  });

  it("refuses a slash, a backslash, a NUL and white space", () => {
    expect(refusal("out/a")).toBe(
      '--expected-ext "out/a" must hold no slash, no backslash, no NUL and no white space',
    );
    expect(refusal(".out put")).toBe(
      '--expected-ext ".out put" must hold no slash, no backslash, no NUL and no white space',
    );
    for (const text of ["/", "a\\b", "a\u0000b", " .out", ".out\n", "\t"])
      expect(refusal(text)).toContain("must hold no slash");
  });

  it("starts every refusal with the name of the option", () => {
    for (const text of ["", ".exit", "a/b", "a b"])
      expect(refusal(text).startsWith("--expected-ext ")).toBe(true);
  });
});

describe("expectedPath and exitCodePath", () => {
  it("add the suffix to the path of the corpus file", () => {
    expect(expectedPath("corpus/a.src", ".expected")).toBe(
      "corpus/a.src.expected",
    );
    expect(expectedPath("a", "-out")).toBe("a-out");
    expect(exitCodePath("corpus/a.src")).toBe("corpus/a.src.exit");
  });
});

describe("goldenCases", () => {
  it("keeps the cases of a mixed list in order and drops the golden files", () => {
    const files = [
      "corpus/a.src",
      "corpus/a.src.exit",
      "corpus/a.src.expected",
      "corpus/b.src",
      "corpus/b.src.expected",
      "corpus/expected.src",
      "corpus/notes.exit",
    ];
    expect(goldenCases(files, ".expected")).toEqual([
      "corpus/a.src",
      "corpus/b.src",
      "corpus/expected.src",
    ]);
  });

  it("takes only the given suffix and .exit as golden", () => {
    const files = ["a.c", "a.c.exit", "a.c.expected", "a.c.out"];
    expect(goldenCases(files, ".out")).toEqual(["a.c", "a.c.expected"]);
  });

  it("gives no case for golden files alone", () => {
    expect(goldenCases(["a.c.exit", "a.c.out"], ".out")).toEqual([]);
    expect(goldenCases([], ".out")).toEqual([]);
  });
});

describe("parseExitCode", () => {
  it("reads one number from 0 to 255 with white space around it", () => {
    expect(parseExitCode("0\n")).toEqual({ ok: true, value: 0 });
    expect(parseExitCode("  3  ")).toEqual({ ok: true, value: 3 });
    expect(parseExitCode("255")).toEqual({ ok: true, value: 255 });
    expect(parseExitCode("\t007\r\n")).toEqual({ ok: true, value: 7 });
  });

  it("refuses a number past 255, a sign, hex, the empty text and anything else", () => {
    const refused = [
      "256",
      "-1",
      "0x1",
      "",
      " \n",
      "+1",
      "1.0",
      "1e2",
      "1 2",
      "1\n2\n",
      "1000",
      "one",
    ];
    for (const text of refused)
      expect(parseExitCode(text)).toEqual({
        ok: false,
        error: "must hold one exit code from 0 to 255",
      });
  });
});

describe("expectedRun", () => {
  it("is a run that ended with the code and printed the stdout", () => {
    expect(expectedRun("out\n", 3)).toEqual({
      code: 3,
      stdout: "out\n",
      timedOut: false,
    });
  });

  it("makes compareRuns the golden comparison", () => {
    const subject = { code: 1, stdout: "error: no main\n", timedOut: false };
    expect(compareRuns(subject, expectedRun("error: no main", 1))).toBeNull();
    expect(compareRuns(subject, expectedRun("error: no main\n", 0))).toBe(
      "exit codes differ",
    );
    expect(compareRuns(subject, expectedRun("error: main\n", 1))).toBe(
      "first difference at line 1",
    );
    const late = { code: null, stdout: "", timedOut: true };
    expect(compareRuns(late, expectedRun("", 0))).toBe("timed out");
  });
});

describe("formatGoldenProblems", () => {
  it("prints one problem and how many cases have one", () => {
    expect(formatGoldenProblems([missing("corpus/b.src")], 3)).toBe(
      [
        "FAILED corpus/b.src: the expected file corpus/b.src.expected is missing",
        "1 of 3 cases have no usable expected file; no case was run",
      ].join("\n"),
    );
  });

  it("prints the first five of seven problems and counts them all", () => {
    const problems = Array.from({ length: 7 }, (_, index) =>
      missing(`f${index}.src`),
    );
    expect(formatGoldenProblems(problems, 9)).toBe(
      [
        "FAILED f0.src: the expected file f0.src.expected is missing",
        "FAILED f1.src: the expected file f1.src.expected is missing",
        "FAILED f2.src: the expected file f2.src.expected is missing",
        "FAILED f3.src: the expected file f3.src.expected is missing",
        "FAILED f4.src: the expected file f4.src.expected is missing",
        "7 of 9 cases have no usable expected file; no case was run",
      ].join("\n"),
    );
  });

  it("prints the reason of each problem as it is given", () => {
    const problem = {
      file: "a.c",
      reason: "a.c.exit must hold one exit code from 0 to 255",
    };
    expect(formatGoldenProblems([problem], 1)).toBe(
      [
        "FAILED a.c: a.c.exit must hold one exit code from 0 to 255",
        "1 of 1 cases have no usable expected file; no case was run",
      ].join("\n"),
    );
  });

  it("starts each problem with the word IA quotes from a failed test", () => {
    const text = formatGoldenProblems([missing("corpus/b.src")], 3);
    expect(failureLines(text)).toBe(
      "FAILED corpus/b.src: the expected file corpus/b.src.expected is missing",
    );
  });
});
