import { describe, expect, it } from "vitest";
import { colocatedTestPath } from "./inventionColocatedTestPath.js";
import {
  candidatePaths,
  importSpecifiers,
  languageOf,
} from "./inventionLanguageImports.js";
import { generateMutants } from "./inventionMutants.js";
import { discoverTests, isTestFile } from "./inventionTestDiscovery.js";

describe("C language support", () => {
  it("maps .c and .h to c", () => {
    expect(languageOf("src/a.c")).toBe("c");
    expect(languageOf("src/a.h")).toBe("c");
  });

  it("reads quoted includes and ignores angle brackets", () => {
    const text =
      '#include <stdio.h>\n#include "add.h"\n  # include "util/x.h"\n';
    expect(importSpecifiers("c", text)).toEqual(["add.h", "util/x.h"]);
  });

  it("resolves an include beside the file, under src or under arch, with the .c sibling", () => {
    expect(candidatePaths("c", "tests/test_add.c", "add.h", {})).toEqual([
      "tests/add.h",
      "src/add.h",
      "arch/add.h",
      "tests/add.c",
      "src/add.c",
      "arch/add.c",
    ]);
  });

  it("recognizes tests/test_x.c and colocates src/x.c there", () => {
    expect(isTestFile("tests/test_add.c")).toBe(true);
    expect(isTestFile("tests/check.h")).toBe(false);
    expect(isTestFile("src/add.c")).toBe(false);
    expect(colocatedTestPath("src/add.c")).toBe("tests/test_add.c");
    expect(colocatedTestPath("src/add.h")).toBe("tests/test_add.c");
    expect(colocatedTestPath("lib/pkg/src/add.c")).toBe(
      "lib/pkg/tests/test_add.c",
    );
    expect(colocatedTestPath("tests/test_add.c")).toBeNull();
  });

  it("discovers tests/test_x.c for src/x.c and src/x.h", () => {
    const tests = ["tests/test_add.c", "tests/test_sub.c"];
    expect(discoverTests(["src/add.c"], tests, new Map())).toEqual([
      "tests/test_add.c",
    ]);
    expect(discoverTests(["src/sub.h"], tests, new Map())).toEqual([
      "tests/test_sub.c",
    ]);
  });
});

describe("C mutants", () => {
  const run = (source: string) => generateMutants(source, 100, "src/a.c");

  it("turns a value return into return 0", () => {
    const ops = run("int f(int a) {\n  return a + 1;\n}\n").filter(
      (m) => m.operator === "return->empty",
    );
    expect(ops.map((m) => m.text.split("\n")[1])).toEqual(["  return 0;"]);
  });

  it("makes no return mutant for a bare return or return 0", () => {
    expect(run("void f(void) {\n  return;\n}\n")).toEqual([]);
    expect(
      run("int f(void) {\n  return 0;\n}\n").filter(
        (m) => m.operator === "return->empty",
      ),
    ).toEqual([]);
  });

  it("leaves preprocessor lines alone", () => {
    expect(run('#define LIMIT 10\n  #if A == 1\n#include "a.h"\n')).toEqual([]);
  });

  it("leaves the continuation lines of a multi-line macro alone, then mutates code again", () => {
    const source =
      "#define MAX(a, b) \\\n  ((a) > (b) ? \\\n   (a) : (b))\nint f(int a) {\n  return a > 1;\n}\n";
    const lines = run(source).map((m) => m.line);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line === 5)).toBe(true);
  });

  it("does not treat a Python comment ending in a backslash as a continuation", () => {
    const lines = generateMutants("# note \\\nx = a > 1\n", 100, "a.py").map(
      (m) => m.line,
    );
    expect(lines).toContain(2);
  });
});
