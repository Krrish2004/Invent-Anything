import { describe, expect, it } from "vitest";
import { compilerBuilderConventions } from "./inventionCompilerBuilderConventions.js";

const TINY = {
  name: "tiny",
  goal: "A compiler for Tiny, a small typed language, to JavaScript.",
};
const DIFF = ["/n/node", "/r/scripts/ia.mjs", "invention-diff"];
const SUBJECT = ["--subject", '["sh","bin/run"]'];
const GOLDEN_RULE = "This node is tested by corpus files with expected files";
const ORACLE_RULE = "This node is tested by the corpus programs";

const section = (
  testCommand?: readonly string[],
  files: readonly string[] = ["src/lexer.mjs"],
): string =>
  compilerBuilderConventions({
    ...TINY,
    files,
    ...(testCommand !== undefined && { testCommand }),
  });

const bulletsOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.startsWith("- "));

describe("compilerBuilderConventions", () => {
  it("is empty for another goal and for a kernel workspace", () => {
    const files = ["src/a.ts"];
    expect(
      compilerBuilderConventions({ name: "n", goal: "count lines", files }),
    ).toBe("");
    expect(compilerBuilderConventions({ ...TINY, files, kernel: true })).toBe(
      "",
    );
  });

  it("tells a builder how a pass is tested, in under 900 characters", () => {
    const text = section();
    expect(text.startsWith("## Compiler conventions\n\n")).toBe(true);
    expect(text).toContain(
      "This invention reads as a compiler because its name or goal says so; ignore this section if this node is not part of a language implementation.",
    );
    for (const phrase of [
      "small inputs written in the text form of its input",
      "no addresses, no times, no order that depends on hashing",
      "a message and a non-zero exit code, never a crash",
      "never from the code under test without checking it",
      "Never delete or weaken a corpus file, an expected file or an expected-failures line",
    ])
      expect(text).toContain(phrase);
    expect(bulletsOf(text)).toHaveLength(5);
    expect(text.length).toBeLessThan(900);
  });

  it("gives an interpreter the same rules under its own name", () => {
    const text = compilerBuilderConventions({
      name: "lox",
      goal: "A tree-walking interpreter for Lox.",
      files: ["src/eval.mjs"],
    });
    expect(text).toContain("This invention reads as an interpreter because");
    expect(bulletsOf(text)).toEqual(bulletsOf(section()));
  });

  it("says a golden command is tested by corpus files and names its suffix", () => {
    const corpus = ["--corpus", "corpus/errors/*.src"];
    const text = section([
      ...DIFF,
      ...SUBJECT,
      "--expected-ext",
      ".out",
      ...corpus,
    ]);
    expect(bulletsOf(text)).toHaveLength(6);
    expect(text).toContain(
      "- This node is tested by corpus files with expected files, not by a test file: the expected stdout of a corpus file is in the file of the same path plus `.out`, and its expected exit code is 0, or the number in the file of the same path plus `.exit`.",
    );
    expect(text).not.toContain(ORACLE_RULE);
    const joined = section([...DIFF, ...SUBJECT, "--expected-ext=.golden"]);
    expect(joined).toContain("the same path plus `.golden`, and");
    for (const command of [
      [...DIFF, ...SUBJECT, "--expected-ext"],
      [...DIFF, ...SUBJECT, "--expected-ext", "--corpus", "corpus/*.src"],
      [...DIFF, ...SUBJECT, "--expected-ext="],
    ])
      expect(section(command)).toContain(
        "the same path plus the suffix that --expected-ext names, and",
      );
    expect(section(["bin/check", "--expected-ext", ".out"])).toContain(
      GOLDEN_RULE,
    );
  });

  it("says an oracle command is tested by the corpus programs", () => {
    const oracle = ["--oracle", '["sh","bin/ref"]', "--corpus", "corpus/*.c"];
    const text = section([...DIFF, ...SUBJECT, ...oracle]);
    expect(bulletsOf(text)).toHaveLength(6);
    expect(text).toContain(
      "- This node is tested by the corpus programs, not by a test file: the subject command and the oracle command both run on each program, and their exit codes and stdout must be equal.",
    );
    expect(text).not.toContain(GOLDEN_RULE);
    const joined = ["rea", "invention-diff", '--oracle=["bin/ref"]'];
    expect(section(joined)).toContain(ORACLE_RULE);
  });

  it("adds nothing for another command or for none", () => {
    const plain = section();
    expect(section(["make", "test", "TESTS=tests/test_lexer.c"])).toBe(plain);
    expect(section(["bin/check", "--oracle", "bin/ref"])).toBe(plain);
    expect(section([...DIFF, ...SUBJECT, "--corpus", "c/*"])).toBe(plain);
    expect(plain).not.toContain(GOLDEN_RULE);
    expect(plain).not.toContain(ORACLE_RULE);
    expect(plain).not.toContain("test data");
  });

  it("says what planned test data must be", () => {
    for (const files of [
      ["bin/run", "corpus/add.src", "corpus/add.src.expected"],
      ["src/parser.mjs", "tests/golden/parser/if.txt"],
    ]) {
      const text = section(undefined, files);
      expect(bulletsOf(text)).toHaveLength(6);
      expect(text).toContain(
        "- The planned files in a corpus or golden folder are test data: every program there must mean one thing (no undefined or unspecified behaviour, bounded loops).",
      );
    }
    expect(section(undefined, ["src/corpus.mjs", "src/golden.mjs"])).toBe(
      section(),
    );
  });

  it("takes test data by IA's own rule, not from any folder of that name", () => {
    for (const file of [
      "src/corpus/reader.ts",
      "tests/fixtures/golden/a.jsonl",
      "tests/errors/a.src",
      "corpus/../src/lexer.mjs",
    ])
      expect(section(undefined, [file]), file).toBe(section());
    expect(section(undefined, ["test/corpus/b.asm"])).toContain("test data");
  });

  it("stays short with a golden command and planned test data", () => {
    const command = [...DIFF, ...SUBJECT, "--expected-ext", ".out"];
    const text = section(command, ["bin/run", "corpus/a.src"]);
    expect(bulletsOf(text)).toHaveLength(7);
    expect(text.length).toBeLessThan(1200);
  });
});
