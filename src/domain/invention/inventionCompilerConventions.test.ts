import { describe, expect, it } from "vitest";
import {
  compilerKindOf,
  compilerPlannerConventions,
  type CompilerKind,
} from "./inventionCompilerConventions.js";

const TINY = {
  name: "tiny",
  goal: "A compiler for Tiny, a small typed language, to JavaScript.",
};
const LOX = { name: "lox", goal: "A tree-walking interpreter for Lox." };
const DIFF = ["/n/node", "/r/scripts/ia.mjs", "invention-diff"];
const GOLDEN = "Golden example, test_command: ";
const SUITE = "Suite example, test_command: ";
const FUZZ =
  "Fuzz runner on this machine (give it --generator, --subject and --oracle as JSON argv arrays, and --ext the extension of a source file): ";

const kindOf = (goal: string, name = "x"): CompilerKind | undefined =>
  compilerKindOf({ name, goal });

const section = (nodeId: string, diffCommand?: readonly string[]): string =>
  compilerPlannerConventions({
    ...TINY,
    nodeId,
    ...(diffCommand !== undefined && { diffCommand }),
  });

const goalSection = (goal: string): string =>
  compilerPlannerConventions({ name: "x", goal, nodeId: "1" });

const bulletsOf = (text: string): string[] =>
  text.split("\n").filter((line) => line.startsWith("- "));

/** The argv printed after a label, up to the end of that line; empty when that text is not a JSON array of strings. */
const argvAfter = (text: string, label: string): string[] => {
  const line = text.split("\n").find((entry) => entry.startsWith(label));
  const parsed = JSON.parse(line?.slice(label.length) ?? "null") as unknown;
  const words = Array.isArray(parsed) ? (parsed as unknown[]) : [];
  const strings = words.filter(
    (word): word is string => typeof word === "string",
  );
  return strings.length === words.length ? strings : [];
};

const after = (words: readonly string[], option: string): string =>
  words[words.indexOf(option) + 1] ?? "";

const absolutePaths = (text: string): string[] =>
  text.split(/[\s"]+/u).filter((word) => word.startsWith("/"));

describe("compilerKindOf", () => {
  it("reads a compiler from whole words of the name or the goal, in any letter case", () => {
    for (const goal of [
      "A compiler for Tiny",
      "Two COMPILERS that share a front end",
      "a Transpiler from Tiny to JavaScript",
      "transpilers for three dialects",
      "An assembler for a stack machine",
      "Assemblers for two targets",
      "A code generator for x86",
      "a code-generator for x86",
      "Code generators for two targets",
      "A cross-compiler, with its runtime",
    ])
      expect(kindOf(goal), goal).toBe("compiler");
    expect(kindOf("typed expressions to JavaScript", "tiny_compiler")).toBe(
      "compiler",
    );
    expect(compilerKindOf({ ...TINY, kernel: false })).toBe("compiler");
  });

  it("reads an interpreter from its own words", () => {
    for (const goal of [
      "A tree-walking interpreter for Lox",
      "Two Interpreters that share a parser",
      "A BYTECODE engine with a garbage collector",
      "a byte-code engine",
      "a byte code engine",
      "a stack virtual machine",
      "two virtual machines",
      "A small programming language with closures",
      "three programming languages",
    ])
      expect(kindOf(goal), goal).toBe("interpreter");
    expect(kindOf("runs Lox programs", "lox-interpreter")).toBe("interpreter");
  });

  it("does not count decompile, recompile, compilation or another goal", () => {
    for (const goal of [
      "decompile a binary into C",
      "recompile the project when a file changes",
      "a compilation of release notes",
      "a decompiler for class files",
      "count lines",
      "boot a kernel",
    ])
      expect(kindOf(goal), goal).toBeUndefined();
  });

  it("does not join the name and the goal into one phrase", () => {
    expect(kindOf("generator of sitemaps", "code")).toBeUndefined();
    expect(kindOf("machine learning pipeline", "virtual")).toBeUndefined();
    expect(kindOf("code review bot", "byte")).toBeUndefined();
    expect(kindOf("language-server for Tiny", "programming")).toBeUndefined();
  });

  it("lets the compiler words win when both kinds are named", () => {
    expect(kindOf("A tiny stack virtual machine with an assembler")).toBe(
      "compiler",
    );
    expect(kindOf("an interpreter and a compiler for Tiny")).toBe("compiler");
    expect(kindOf("emits x86", "bytecode-compiler")).toBe("compiler");
  });

  it("gives nothing for a kernel workspace", () => {
    expect(compilerKindOf({ ...TINY, kernel: true })).toBeUndefined();
    expect(compilerKindOf({ ...LOX, kernel: true })).toBeUndefined();
  });
});

describe("compilerPlannerConventions", () => {
  it("is empty for another goal and for a kernel workspace", () => {
    expect(goalSection("count lines")).toBe("");
    expect(goalSection("recompile the project on change")).toBe("");
    expect(
      compilerPlannerConventions({ ...TINY, nodeId: "1", kernel: true }),
    ).toBe("");
  });

  it("says why the section is there and that it may be ignored", () => {
    const text = section("1");
    expect(text.startsWith("## Compiler conventions\n\n")).toBe(true);
    expect(text).toContain(
      "This invention reads as a compiler because its name or goal says so; ignore this section if it is not a language implementation.",
    );
    expect(
      compilerPlannerConventions({ ...LOX, nodeId: "1" }).split("\n")[2],
    ).toBe(
      "This invention reads as an interpreter because its name or goal says so; ignore this section if it is not a language implementation.",
    );
  });

  it("gives the full list to nodes of depth 0 to 2", () => {
    const root = section("1");
    expect(bulletsOf(root)).toHaveLength(12);
    expect(section("1.2")).toBe(root);
    expect(section("1.2.1")).toBe(root);
    for (const phrase of [
      "lists them in depends_on and never defines them again",
      "--expected-ext .expected in place of --oracle",
      "an existing leaf (source kind file) pins the manifest",
      "never add a case because it fails",
    ])
      expect(root).toContain(phrase);
    for (const word of [
      "source kind tool, with its version_command",
      "A driver script ends with exec of the program it runs",
      "name what runs the script first (sh bin/run, node bin/run.mjs)",
      'integration "tests"',
      "--stages, a JSON array of objects with the keys name (lower case",
      "corpus/a.src.exit",
      "ia invention-fuzz with fixed seeds",
      "--manifest, --expected-failures and --summary",
      "Each such split has its own expected-failures file",
      "a line that names no case of that split's corpus fails the run",
      "within five minutes",
      "no undefined or unspecified behaviour, bounded loops",
    ])
      expect(root).toContain(word);
  });

  it("gives deeper nodes only the leaf rules, in the same words", () => {
    const deep = section("1.1.1.1", DIFF);
    const short = bulletsOf(deep);
    const full = bulletsOf(section("1"));
    expect(short).toHaveLength(4);
    for (const bullet of short) expect(full).toContain(bullet);
    expect(short.map((bullet) => bullet.slice(0, 12))).toEqual([
      "- Shared for",
      "- One leaf p",
      "- Test data:",
      "- No test_co",
    ]);
    expect(deep.split("\n").slice(0, 3)).toEqual(
      section("1").split("\n").slice(0, 3),
    );
    expect(deep).not.toContain("Conformance");
    expect(deep).not.toContain("example");
    expect(absolutePaths(deep)).toEqual([]);
    expect(section("1.2.2.1.2.1")).toBe(section("1.1.1.1"));
  });

  it("keeps the full list short enough for one brief section", () => {
    const text = section("1");
    expect(text.length).toBeGreaterThan(2500);
    expect(text.length).toBeLessThan(4200);
    expect(goalSection("A self-hosting C compiler").length).toBeLessThan(4500);
    expect(section("1", DIFF).length).toBeLessThan(4850);
  });

  it("leaves out the back ends and the fixpoint test for an interpreter", () => {
    const compiler = section("1");
    const interpreter = compilerPlannerConventions({
      name: "lox",
      goal: "A self-hosting interpreter for Lox.",
      nodeId: "1",
    });
    expect(compiler).toContain("back ends included");
    expect(compiler).toContain("compiles and runs it");
    expect(compiler).toContain("compile-and-run cases");
    expect(interpreter).not.toContain("back end");
    expect(interpreter).not.toContain("compile");
    expect(interpreter).not.toContain("fixpoint");
    expect(interpreter).toContain("a driver takes one source file, runs it,");
    expect(bulletsOf(interpreter)).toHaveLength(12);
  });

  it("adds the fixpoint rule only for a self-hosting compiler", () => {
    expect(section("1")).not.toContain("fixpoint");
    for (const goal of [
      "A self-hosting C compiler",
      "a Self-Hosted compiler for Tiny",
      "A compiler for Tiny that can bootstrap from gcc",
      "A C compiler that compiles itself",
    ]) {
      const text = goalSection(goal);
      expect(bulletsOf(text), goal).toHaveLength(13);
      expect(bulletsOf(text).at(-1), goal).toContain(
        "the outputs of stage 2 and stage 3 are identical",
      );
    }
    const deep = compilerPlannerConventions({
      name: "x",
      goal: "A self-hosting C compiler",
      nodeId: "1.1.1.1",
    });
    expect(deep).not.toContain("fixpoint");
  });

  it("reads the self-hosting words from the name or the goal, each alone", () => {
    const sectionOf = (name: string, goal: string): string =>
      compilerPlannerConventions({ name, goal, nodeId: "1" });
    expect(sectionOf("self-hosted-cc", "A C compiler")).toContain("fixpoint");
    for (const [name, goal] of [
      ["self", "hosted runners for a C compiler"],
      ["compiles", "itself: a compiler for Tiny"],
    ] as const)
      expect(bulletsOf(sectionOf(name, goal)), name).toHaveLength(12);
  });
});

describe("compilerPlannerConventions examples", () => {
  it("ends the full list with a golden and a suite test_command on the machine's argv", () => {
    const text = section("1.2.1", DIFF);
    expect(text.startsWith(`${section("1.2.1")}\n\n${GOLDEN}`)).toBe(true);
    const golden = argvAfter(text, GOLDEN);
    expect(golden.slice(0, DIFF.length)).toEqual(DIFF);
    expect(golden.slice(DIFF.length)).toEqual([
      "--subject",
      '["sh","bin/run"]',
      "--expected-ext",
      ".expected",
      "--corpus",
      "corpus/errors/*.src",
    ]);
    expect(JSON.parse(after(golden, "--subject"))).toEqual(["sh", "bin/run"]);
    const suite = argvAfter(text, SUITE);
    expect(suite.slice(0, DIFF.length)).toEqual(DIFF);
    expect(JSON.parse(after(suite, "--subject"))).toEqual(["sh", "bin/run"]);
    expect(JSON.parse(after(suite, "--oracle"))).toEqual(["sh", "bin/ref"]);
    expect(after(suite, "--corpus")).toBe("third_party/suite/tests/*.src");
    expect(after(suite, "--manifest")).toBe("third_party/suite/SHA256SUMS");
    expect(after(suite, "--expected-failures")).toBe(
      "conformance/expected-failures.txt",
    );
    expect(suite.at(-1)).toBe("--summary");
    expect(suite).not.toContain("--expected-ext");
  });

  it("gives an interpreter the same examples", () => {
    const lox = compilerPlannerConventions({
      ...LOX,
      nodeId: "1",
      diffCommand: DIFF,
    });
    for (const label of [GOLDEN, SUITE, FUZZ])
      expect(argvAfter(lox, label), label).toEqual(
        argvAfter(section("1", DIFF), label),
      );
    expect(argvAfter(lox, GOLDEN)).toContain("corpus/errors/*.src");
  });

  it("names the fuzz runner only when the differential runner's last word is invention-diff", () => {
    expect(argvAfter(section("1", DIFF), FUZZ)).toEqual([
      "/n/node",
      "/r/scripts/ia.mjs",
      "invention-fuzz",
    ]);
    const other = section("1", ["/usr/bin/rea-diff"]);
    expect(argvAfter(other, GOLDEN)[0]).toBe("/usr/bin/rea-diff");
    expect(argvAfter(other, SUITE)[0]).toBe("/usr/bin/rea-diff");
    expect(other).not.toContain("Fuzz runner on this machine");
    expect(other).not.toContain('"invention-fuzz"');
    expect(other).toContain("ia invention-fuzz with fixed seeds");
  });

  it("prints no argv and no absolute path without a differential runner", () => {
    const text = section("1");
    expect(absolutePaths(text)).toEqual([]);
    expect(text).not.toContain("on this machine");
    expect(text).not.toContain('["');
    expect(text).not.toContain("example");
    expect(section("1", [])).toBe(text);
    expect(absolutePaths(section("1", DIFF))).toContain("/n/node");
  });
});
