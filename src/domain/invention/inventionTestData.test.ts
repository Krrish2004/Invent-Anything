import { describe, expect, it } from "vitest";
import { isTestDataFile, splitTestData } from "./inventionTestData.js";
import { isTestFile } from "./inventionTestDiscovery.js";

describe("isTestDataFile", () => {
  it.each([
    "corpus/a.src",
    "golden/x.txt",
    "tests/golden/lexer/a.src.expected",
    "test/corpus/b.asm",
    "tests/corpus/deep/er/c.tiny",
    "test/golden/frame.ppm",
    "corpus/prog.c",
    "test/corpus/prog.js",
  ])("takes %s for test data", (path) => {
    expect(isTestDataFile(path)).toBe(true);
  });

  it.each([
    "src/corpus/index.ts",
    "tests/fixtures/invention/golden/a.jsonl",
    "lib/golden.ts",
    "corpus.txt",
    "corpus",
    "tests/golden",
    "tests/corpus.txt",
    "tests/errors/a.src",
    "tests/tests/golden/a.txt",
    "packages/x/tests/golden/a.txt",
    "Corpus/a.src",
    "corpora/a.src",
    "src/lexer.mjs",
  ])("takes %s for source", (path) => {
    expect(isTestDataFile(path)).toBe(false);
  });

  it("ignores a leading ./", () => {
    expect(isTestDataFile("./corpus/a.src")).toBe(true);
    expect(isTestDataFile("././tests/golden/a.src.expected")).toBe(true);
    expect(isTestDataFile("./src/corpus/a.src")).toBe(false);
  });

  it("never takes a path with a backslash for data", () => {
    expect(isTestDataFile("corpus\\a.src")).toBe(false);
    expect(isTestDataFile("tests\\golden\\a.src.expected")).toBe(false);
    expect(isTestDataFile("corpus/programs\\a.src")).toBe(false);
  });

  it("keeps a test file under a data folder a test file", () => {
    expect(isTestDataFile("tests/golden/a.test.ts")).toBe(false);
    expect(isTestDataFile("corpus/test_add.py")).toBe(false);
    expect(isTestDataFile("golden/x_test.go")).toBe(false);
    expect(isTestDataFile("tests/corpus/__tests__/a.js")).toBe(false);
  });

  it("refuses a path it cannot place for certain", () => {
    expect(isTestDataFile("corpus/../src/lexer.mjs")).toBe(false);
    expect(isTestDataFile("../corpus/a.src")).toBe(false);
    expect(isTestDataFile("/corpus/a.src")).toBe(false);
    expect(isTestDataFile("corpus//a.src")).toBe(false);
    expect(isTestDataFile("corpus/./a.src")).toBe(false);
    expect(isTestDataFile("corpus/")).toBe(false);
    expect(isTestDataFile("")).toBe(false);
  });
});

describe("splitTestData", () => {
  const golden = [
    "tests/golden/a.src",
    "tests/golden/a.src.expected",
    "tests/golden/b.src",
  ];

  it("moves the data out of the sources and keeps the order", () => {
    const planned = [
      "tests/golden/a.src",
      "src/lexer.mjs",
      "corpus/b.src",
      "src/tokens.mjs",
      "tests/golden/a.src.expected",
    ];
    expect(splitTestData(planned)).toEqual({
      sources: ["src/lexer.mjs", "src/tokens.mjs"],
      data: [
        "tests/golden/a.src",
        "corpus/b.src",
        "tests/golden/a.src.expected",
      ],
    });
  });

  it("splits what is left of a leaf once its test files are taken out", () => {
    const planned = ["src/lexer.mjs", "test/lexer.test.mjs", ...golden];
    const others = planned.filter((file) => !isTestFile(file));
    expect(splitTestData(others)).toEqual({
      sources: ["src/lexer.mjs"],
      data: golden,
    });
  });

  it("keeps every file of a leaf that plans only data as a source", () => {
    const split = splitTestData(golden);
    expect(split).toEqual({ sources: golden, data: [] });
    expect(split.sources).not.toBe(golden);
  });

  it("keeps the corpus of a leaf that plans only a test and its data as sources", () => {
    const planned = ["corpus/add.asm", "corpus/loop.asm", "test/e2e.test.mjs"];
    const others = planned.filter((file) => !isTestFile(file));
    expect(splitTestData(others)).toEqual({
      sources: ["corpus/add.asm", "corpus/loop.asm"],
      data: [],
    });
  });

  it("leaves a leaf without data alone", () => {
    expect(splitTestData(["src/a.ts", "src/b.ts"])).toEqual({
      sources: ["src/a.ts", "src/b.ts"],
      data: [],
    });
  });

  it("splits the empty list into two empty lists", () => {
    expect(splitTestData([])).toEqual({ sources: [], data: [] });
  });
});
