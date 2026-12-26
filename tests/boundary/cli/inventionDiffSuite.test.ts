import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DiffSpawnError } from "../../../src/cli/inventionDiffRunner.js";
import {
  CASE_B,
  MARKED_SUBJECT,
  THREE_CASES,
  goldenPlan,
  oraclePlan,
  suiteFolder,
  suiteIn,
} from "./inventionDiffSuiteWorkspace.js";

const node = process.execPath;
const LINE_1 = "first difference at line 1";

/** Seven cases that all fail at line 1: `upper.mjs` prints `X` and every expected file holds `y`. */
const sevenFailing = (): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const name of ["c1", "c2", "c3", "c4", "c5", "c6", "c7"]) {
    files[`corpus/${name}.src`] = "x\n";
    files[`corpus/${name}.src.expected`] = "y\n";
  }
  return files;
};

describe("runSuite in golden mode", () => {
  it("prints N of N cases match when every case prints its expected file", async () => {
    const dir = await suiteFolder(THREE_CASES);
    expect(await suiteIn(dir, goldenPlan(), "corpus/*.src")).toEqual({
      text: "3 of 3 cases match",
      ok: true,
    });
  });

  it("takes the golden files that the glob matches for no cases", async () => {
    const files = { ...THREE_CASES, "corpus/c.src.exit": "0\n" };
    const dir = await suiteFolder(files);
    expect(await suiteIn(dir, goldenPlan(), "corpus/*")).toEqual({
      text: "3 of 3 cases match",
      ok: true,
    });
  });

  it("reports a case that does not print its expected file and ends with the tally", async () => {
    const wrong = { ...THREE_CASES, "corpus/b.src.expected": "CASE X\n" };
    const dir = await suiteFolder(wrong);
    expect(await suiteIn(dir, goldenPlan(), "corpus/*")).toEqual({
      text: [
        `MISMATCH ${CASE_B}: ${LINE_1}`,
        "  subject exit 0, expected exit 0",
        '  subject stdout: "CASE B\\n"',
        '  expected stdout: "CASE X\\n"',
        "2 of 3 cases match",
      ].join("\n"),
      ok: false,
    });
  });

  it("passes a non-zero exit code that an .exit file names and fails one without that file", async () => {
    const dir = await suiteFolder({
      "corpus/a.src": "exit 3\n",
      "corpus/a.src.exit": "3\n",
      "corpus/a.src.expected": "EXIT 3\n",
      "corpus/b.src": "exit 4\n",
      "corpus/b.src.expected": "EXIT 4\n",
    });
    expect(await suiteIn(dir, goldenPlan(), "corpus/*")).toEqual({
      text: [
        `MISMATCH ${CASE_B}: exit codes differ`,
        "  subject exit 4, expected exit 0",
        '  subject stdout: "EXIT 4\\n"',
        '  expected stdout: "EXIT 4\\n"',
        "1 of 2 cases match",
      ].join("\n"),
      ok: false,
    });
  });

  it("runs no case when an expected file is missing", async () => {
    const dir = await suiteFolder({
      "corpus/a.src": "case a\n",
      "corpus/a.src.expected": "CASE A\n",
      "corpus/b.src": "case b\n",
    });
    const plan = goldenPlan({ subject: MARKED_SUBJECT });
    expect(await suiteIn(dir, plan, "corpus/*")).toEqual({
      text: [
        `FAILED ${CASE_B}: the expected file ${CASE_B}.expected is missing`,
        "1 of 2 cases have no usable expected file; no case was run",
      ].join("\n"),
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });

  it("fails when the glob matches golden files alone", async () => {
    const dir = await suiteFolder(THREE_CASES);
    expect(await suiteIn(dir, goldenPlan(), "corpus/*.expected")).toEqual({
      text: "the corpus corpus/*.expected matched no file",
      ok: false,
    });
  });
});

describe("runSuite report", () => {
  it("prints one summary line for each folder of the corpus", async () => {
    const dir = await suiteFolder({
      "suite/lex/a.src": "case a\n",
      "suite/lex/a.src.expected": "CASE A\n",
      "suite/lex/b.src": "case b\n",
      "suite/lex/b.src.expected": "CASE B\n",
      "suite/parse/c.src": "case c\n",
      "suite/parse/c.src.expected": "CASE C\n",
    });
    const plan = goldenPlan({ summary: true });
    expect(await suiteIn(dir, plan, "suite/*/*.src")).toEqual({
      text: [
        `${join("suite", "lex")}: 2 of 2 cases match`,
        `${join("suite", "parse")}: 1 of 1 cases match`,
        "3 of 3 cases match",
      ].join("\n"),
      ok: true,
    });
  });

  it("names the oracle in a mismatch and counts the case in the summary", async () => {
    const dir = await suiteFolder({
      "t/one/a.txt": "ABC\n",
      "t/two/b.txt": "abc\n",
    });
    const plan = oraclePlan({ summary: true });
    expect(await suiteIn(dir, plan, "t/*/*.txt")).toEqual({
      text: [
        `MISMATCH ${join("t", "two", "b.txt")}: ${LINE_1}`,
        "  subject exit 0, oracle exit 0",
        '  subject stdout: "ABC\\n"',
        '  oracle stdout: "abc\\n"',
        `${join("t", "one")}: 1 of 1 cases match`,
        `${join("t", "two")}: 0 of 1 cases match`,
        "1 of 2 cases match",
      ].join("\n"),
      ok: false,
    });
  });

  it("names the first of three stages that differs from the reference and does not run the third", async () => {
    const dir = await suiteFolder({
      "corpus/a.src": "let x\n",
      "corpus/a.src.expected": "let x\n",
    });
    const stages = [
      { name: "parse", argv: [node, "same.mjs"] },
      { name: "lower", argv: [node, "upper.mjs"] },
      { name: "emit", argv: MARKED_SUBJECT },
    ];
    expect(await suiteIn(dir, goldenPlan({ stages }), "corpus/*")).toEqual({
      text: [
        `MISMATCH ${join("corpus", "a.src")}: ${LINE_1}`,
        "  subject exit 0, expected exit 0",
        '  subject stdout: "LET X\\n"',
        '  expected stdout: "let x\\n"',
        `  first failing stage: lower (${LINE_1})`,
        "0 of 1 cases match",
      ].join("\n"),
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });

  it("names the sixth and seventh failing case in FAILED lines above the five blocks", async () => {
    const dir = await suiteFolder(sevenFailing());
    const result = await suiteIn(dir, goldenPlan(), "corpus/*");
    const lines = result.text.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      `FAILED ${join("corpus", "c6.src")}: ${LINE_1}`,
      `FAILED ${join("corpus", "c7.src")}: ${LINE_1}`,
      `MISMATCH ${join("corpus", "c1.src")}: ${LINE_1}`,
    ]);
    const blocks = lines.filter((line) => line.startsWith("MISMATCH "));
    expect(blocks).toHaveLength(5);
    expect(lines.at(-1)).toBe("0 of 7 cases match");
    expect(result.ok).toBe(false);
  });

  it("runs the stages of the five failing cases that have a block and of no other", async () => {
    const dir = await suiteFolder(sevenFailing());
    // The stage adds one x to the file `runs` each time it runs, and its output differs at line 1.
    const stages = [{ name: "parse", argv: [node, "counted.mjs", "runs"] }];
    const result = await suiteIn(dir, goldenPlan({ stages }), "corpus/*");
    const stageLine = `  first failing stage: parse (${LINE_1})`;
    const lines = result.text.split("\n");
    expect(lines.filter((line) => line === stageLine)).toHaveLength(5);
    expect(readFileSync(join(dir, "runs"), "utf8")).toBe("xxxxx");
  });

  it("lets the oracle end before it reports a subject that cannot start", async () => {
    const dir = await suiteFolder({ "corpus/a.src": "case a\n" });
    const plan = oraclePlan({
      subject: ["/nonexistent/tiny-compiler"],
      oracle: [node, "late.mjs", "done"],
    });
    const run = suiteIn(dir, plan, "corpus/*");
    await expect(run).rejects.toThrow(DiffSpawnError);
    // The oracle writes this file as its last act: it exists only if the run waited for the oracle.
    expect(existsSync(join(dir, "done"))).toBe(true);
  });

  it("refuses a plan with neither an oracle nor expected files and runs no case", async () => {
    const dir = await suiteFolder({ "corpus/a.src": "case a\n" });
    const plan = {
      subject: MARKED_SUBJECT,
      stdin: false,
      timeoutMs: 10_000,
      summary: false,
    };
    expect(await suiteIn(dir, plan, "corpus/*")).toEqual({
      text: "give exactly one of --oracle and --expected-ext",
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });
});
