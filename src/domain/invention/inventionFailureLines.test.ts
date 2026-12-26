import { describe, expect, it } from "vitest";

import { failureLines } from "./inventionFailureLines.js";

describe("failureLines", () => {
  it("names node --test failures once, without the summary heading or durations", () => {
    const output = [
      "✔ let and shadowing (0.43ms)",
      "✖ corpus b09-b16 differential (1312.304533ms)",
      "ℹ tests 173",
      "ℹ fail 1",
      "✖ failing tests:",
      "",
      "test at test/corpus_b09_b16.test.mjs:5:1",
      "✖ corpus b09-b16 differential (1312.304533ms)",
    ].join("\n");
    expect(failureLines(output)).toBe("✖ corpus b09-b16 differential");
  });

  it("names vitest, pytest, go, cargo, TAP and C check failures", () => {
    const output = [
      " FAIL  src/a.test.ts > adds",
      "   × adds two numbers 3ms",
      "FAILED tests/test_x.py::test_y - assert 1 == 2",
      "--- FAIL: TestParse (0.00s)",
      "test lexer::tests::eof ... FAILED",
      "not ok 3 - parses numbers",
      "tests/test_add.c:4: CHECK(add(2, 3) == 6) failed",
      "thread 'main' panicked at src/main.rs:2:5:",
      "✔ passes",
    ].join("\n");
    const lines = failureLines(output).split("\n");
    expect(lines).toEqual([
      "FAIL  src/a.test.ts > adds",
      "× adds two numbers 3ms",
      "FAILED tests/test_x.py::test_y - assert 1 == 2",
      "--- FAIL: TestParse",
      "test lexer::tests::eof ... FAILED",
      "not ok 3 - parses numbers",
      "tests/test_add.c:4: CHECK(add(2, 3) == 6) failed",
      "thread 'main' panicked at src/main.rs:2:5:",
    ]);
  });

  it("keeps at most eight failure lines", () => {
    const output = Array.from({ length: 12 }, (_, i) => `✖ case ${i}`).join(
      "\n",
    );
    expect(failureLines(output).split("\n")).toHaveLength(8);
  });

  it("falls back to the end of the output when no line names a failure", () => {
    const output = `${"x".repeat(700)}\nmake: *** [Makefile:8: test] Error 1`;
    const summary = failureLines(output);
    expect(summary.endsWith("Error 1")).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(600);
  });

  it("keeps exactly the first eight lines and exactly 600 characters of them", () => {
    const eight = Array.from({ length: 12 }, (_, i) => `✖ case ${i}`);
    expect(failureLines(eight.join("\n"))).toBe(eight.slice(0, 8).join("\n"));
    const long = `✖ ${"a".repeat(700)}`;
    expect(failureLines(long)).toBe(long.slice(0, 600));
  });

  it("falls back to exactly the last 600 characters, left-trimmed", () => {
    expect(failureLines(`${"x".repeat(50)}${"y".repeat(600)}`)).toBe(
      "y".repeat(600),
    );
    expect(failureLines(`  ${"z".repeat(10)}\n`)).toBe("z".repeat(10));
  });
});
