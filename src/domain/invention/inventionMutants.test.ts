import { describe, expect, it } from "vitest";
import { generateMutants } from "./inventionMutants.js";

const lines = (...rows: string[]) => rows.join("\n");
const only = (source: string) =>
  generateMutants(source, 100).map((m) => [m.line, m.operator, m.text]);

describe("generateMutants in TypeScript type positions", () => {
  // A real survey flagged `readonly not_started?: true;` as weak: a type is erased at run time,
  // so no test can tell `true` from `false` there.
  it("leaves interface and type members alone in TypeScript files", () => {
    const source = lines(
      "export interface Outcome {",
      "  readonly not_started?: true;",
      "  readonly limit: 120;",
      "  passed: boolean;",
      "}",
      "export type Flag = true;",
    );
    expect(generateMutants(source, 100, "src/a.ts")).toEqual([]);
  });

  it("still mutates values: object properties, returns and assignments", () => {
    const source = lines(
      "const entry = {",
      "  passed: true,",
      "};",
      "const limit = 120;",
      "return false;",
    );
    const operators = generateMutants(source, 100, "src/a.ts").map(
      (m) => `${m.line}:${m.operator}`,
    );
    expect(operators).toEqual(
      expect.arrayContaining(["2:true->false", "4:n->n+1", "5:false->true"]),
    );
  });

  it("keeps mutating such lines in Python, where they are code", () => {
    expect(
      generateMutants("  flag: bool = True", 100, "a.py").map(
        (m) => m.operator,
      ),
    ).toContain("True->False");
  });
});

describe("generateMutants", () => {
  it("mutates equality, comparison, logic, boolean and integer operators", () => {
    const text = (line: string) =>
      generateMutants(line, 100).map((m) => m.text);
    // `if (...)` lines now also have an if-negate candidate; the operator one stays first.
    expect(text("if (a === b) {}")[0]).toBe("if (a !== b) {}");
    expect(text("if (a !== b) {}")[0]).toBe("if (a === b) {}");
    expect(text("a == b")).toEqual(["a != b"]);
    expect(text("a != b")).toEqual(["a == b"]);
    expect(text("a <= b")).toEqual(["a > b"]);
    expect(text("a >= b")).toEqual(["a < b"]);
    expect(text("a < b")).toEqual(["a >= b"]);
    expect(text("a > b")).toEqual(["a <= b"]);
    expect(text("a && b")).toEqual(["a || b"]);
    expect(text("a || b")).toEqual(["a && b"]);
    expect(text("x = true")).toEqual(["x = false"]);
    expect(text("x = False")).toEqual(["x = True"]);
    expect(text("return 3")).toEqual(["return 3 + 1"]);
  });

  it("does not treat === as == and gives every site its own mutant", () => {
    const mutants = generateMutants("a === b && c === d", 100);
    expect(mutants.map((m) => m.operator)).toEqual([
      "===->!==",
      "===->!==",
      "&&->||",
    ]);
    expect(mutants[0]?.text).toBe("a !== b && c === d");
    expect(mutants[1]?.text).toBe("a === b && c !== d");
  });

  it("handles Python and Go or Rust like lines", () => {
    expect(only("if x and y:")).toEqual([
      [1, "and->or", "if x or y:"],
      [1, "if-negate", "if not (x and y):"],
    ]);
    expect(only("    if x or y:")[0]?.[2]).toBe("    if x and y:");
    expect(only("if err != nil {")[0]?.[2]).toBe("if err == nil {");
    expect(only("while i < 10 {")[0]?.[2]).toBe("while i >= 10 {");
    expect(only("let v: Vec<u8> = Vec::new();")).toEqual([]);
  });

  it("keeps string contents and trailing comments untouched", () => {
    const source = lines(
      'const s = "a === b && true";',
      "const t = a === b; // c === d",
      "v = a and b # or c",
    );
    const mutants = generateMutants(source, 100);
    expect(mutants.map((m) => m.line)).toEqual([2, 3]);
    expect(mutants[0]?.text.split("\n")[1]).toBe(
      "const t = a !== b; // c === d",
    );
    expect(mutants[1]?.text.split("\n")[2]).toBe("v = a or b # or c");
  });

  it("skips comment-only, import, use and multi-line comment or docstring lines", () => {
    const source = lines(
      'import x from "a === b";',
      "use a::b; // true",
      "from a import b",
      "// a === b",
      "# a and b",
      "/* start",
      " * a === b",
      " end a === b */",
      '"""',
      "doc a and b",
      '"""',
      "ok = 1 < 2",
    );
    expect(generateMutants(source, 100).map((m) => m.line)).toEqual([
      12, 12, 12,
    ]);
  });

  it("is deterministic and spreads max picks evenly", () => {
    const source = Array.from({ length: 10 }, (_, i) => `x${i} = a == b`).join(
      "\n",
    );
    const picked = generateMutants(source, 4);
    expect(picked.map((m) => m.line)).toEqual([1, 3, 6, 8]);
    expect(generateMutants(source, 4)).toEqual(picked);
    expect(generateMutants(source, 10)).toHaveLength(10);
    expect(generateMutants(source, 0)).toEqual([]);
  });

  it("removes lone call statements only", () => {
    const one = (row: string) =>
      only(row).filter((m) => m[1] === "call->removed");
    expect(one("  audit.log(x, 1);")).toEqual([[1, "call->removed", "  ;"]]);
    expect(one("run();")).toEqual([[1, "call->removed", ";"]]);
    for (const row of [
      "return f(x);",
      "const a = f(x);",
      "let a = f(x);",
      "throw g(x);",
      "await a = f();",
      "a = f(x);",
      "import(x);",
      "f(x) // c",
      "// f(x);",
    ])
      expect(one(row)).toEqual([]);
    expect(one('f("a;"); // z')).toEqual([[1, "call->removed", ";"]]);
  });

  it("negates if and while conditions, including nested parens and Python", () => {
    const pick = (row: string, op: string) =>
      only(row).find((m) => m[1] === op)?.[2];
    expect(pick("if (f(a) && b) {", "if-negate")).toBe("if (!(f(a) && b)) {");
    expect(pick("} else if (a) {", "if-negate")).toBe("} else if (!(a)) {");
    expect(pick("while (i < n) {", "while-negate")).toBe("while (!(i < n)) {");
    expect(pick("  if ready:", "if-negate")).toBe("  if not (ready):");
    expect(pick("while x:", "while-negate")).toBe("while not (x):");
    expect(pick('if ("(" === s) {', "if-negate")).toBe('if (!("(" === s)) {');
    expect(pick("// if (a) {", "if-negate")).toBeUndefined();
    expect(pick("if err != nil {", "if-negate")).toBeUndefined();
  });

  it("turns returns into empty returns for TS, JS and Python only", () => {
    const ops = (row: string, file?: string) =>
      generateMutants(row, 100, file)
        .filter((m) => m.operator === "return->empty")
        .map((m) => m.text);
    expect(ops("  return a + b;")).toEqual(["  return undefined;"]);
    expect(ops("return a;", "x.ts")).toEqual(["return undefined;"]);
    expect(ops("return a;", "x.jsx")).toEqual(["return undefined;"]);
    expect(ops("  return a", "x.py")).toEqual(["  return None"]);
    expect(ops("return a;", "x.rs")).toEqual([]);
    expect(ops("return a", "x.go")).toEqual([]);
    expect(ops("return a", "x.py").length).toBe(1);
    expect(ops("return a")).toEqual([]);
    expect(ops("return;")).toEqual([]);
    expect(ops("return undefined;")).toEqual([]);
    expect(ops("return (", "x.py")).toEqual([]);
    expect(ops("return None", "x.py")).toEqual([]);
  });

  it("spreads the new operators evenly with the old ones", () => {
    const source = lines("f();", "if (a) {", "return 1;", "}");
    const all = generateMutants(source, 100, "a.ts").map((m) => m.operator);
    expect(all).toContain("call->removed");
    expect(all).toContain("if-negate");
    expect(all).toContain("return->empty");
    expect(generateMutants(source, 2, "a.ts")).toHaveLength(2);
  });
});
