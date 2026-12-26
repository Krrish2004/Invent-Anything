import { describe, expect, it } from "vitest";

import {
  closeOf,
  splitAttributes,
  splitCommas,
  statementsOf,
  typeHead,
} from "./inventionCHeaderScan.js";

/** The text of each statement of a code, up to its semicolon or closing brace. */
const texts = (code: string): string[] => {
  const found = statementsOf(code, 0, code.length);
  return found.map(({ start, end }) => code.slice(start, end + 1));
};

describe("closeOf", () => {
  it("finds the bracket that closes a group, of any kind", () => {
    expect(closeOf("f(a, (b))", 1, 9)).toBe(8);
    expect(closeOf("{ a[1] (x) }", 0, 12)).toBe(11);
    expect(closeOf("[4][4]", 0, 6)).toBe(2);
  });

  it("skips brackets inside string and character literals", () => {
    expect(closeOf('{ "}" }', 0, 7)).toBe(6);
    expect(closeOf("{ '}' }", 0, 7)).toBe(6);
    expect(closeOf('{ "\\"}" }', 0, 9)).toBe(8);
  });

  it("answers -1 for a group that does not close before the limit", () => {
    expect(closeOf("{ {", 0, 3)).toBe(-1);
    expect(closeOf("(a) b)", 0, 2)).toBe(-1);
    expect(closeOf("(", 0, 1)).toBe(-1);
  });
});

describe("splitCommas", () => {
  it("splits at commas outside brackets and literals", () => {
    const code = 'a, f(b, c), [d, e], "x,y" , z';
    expect(splitCommas(code, 0, code.length)).toEqual([
      "a",
      " f(b, c)",
      " [d, e]",
      ' "x,y" ',
      " z",
    ]);
  });

  it("stays inside its range", () => {
    expect(splitCommas("{A = 1, B}", 1, 9)).toEqual(["A = 1", " B"]);
    expect(splitCommas("", 0, 0)).toEqual([""]);
  });

  it("keeps the rest whole after a bracket that never closes", () => {
    expect(splitCommas("a, (b, c", 0, 8)).toEqual(["a", " (b, c"]);
  });
});

describe("splitAttributes", () => {
  it("takes out __attribute__ groups and __packed", () => {
    const one = splitAttributes(" __attribute__((packed)) foo ");
    expect(one.rest.trim()).toBe("foo");
    expect(one.attributes).toBe("__attribute__((packed))");
    const two = splitAttributes("x __packed __attribute__ ((aligned(8)))");
    expect(two.rest.trim()).toBe("x");
    expect(two.attributes).toBe("__packed __attribute__ ((aligned(8)))");
  });

  it("leaves a text without attributes as it is", () => {
    expect(splitAttributes("struct node *next")).toEqual({
      rest: "struct node *next",
      attributes: "",
    });
    expect(splitAttributes("int __packed__;").attributes).toBe("");
  });

  it("takes an attribute that never closes to the end", () => {
    expect(splitAttributes("a __attribute__((packed")).toEqual({
      rest: "a  ",
      attributes: "__attribute__((packed",
    });
  });
});

describe("typeHead", () => {
  it("reads the keyword, the tag and a typedef", () => {
    expect(typeHead("struct node ")).toEqual({
      kind: "struct",
      tag: "node",
      typedef: false,
      at: 0,
      attributes: "",
    });
    expect(typeHead("typedef union ")).toEqual({
      kind: "union",
      tag: null,
      typedef: true,
      at: 8,
      attributes: "",
    });
    expect(typeHead("static const enum color")).toEqual({
      kind: "enum",
      tag: "color",
      typedef: false,
      at: 13,
      attributes: "",
    });
    expect(typeHead("__extension__ typedef struct ")?.at).toBe(22);
  });

  it("collects the attributes written before the body", () => {
    const head = typeHead("struct __attribute__((packed)) foo __packed ");
    expect(head?.tag).toBe("foo");
    expect(head?.attributes).toBe("__attribute__((packed)) __packed");
  });

  it("refuses the head of a function, a variable and other text", () => {
    const others = [
      "struct node *make(void) ",
      "static inline struct node *f(void) ",
      "struct point p = ",
      "int f(void) ",
      "structure x",
      "",
    ];
    for (const head of others) expect(typeHead(head), head).toBeUndefined();
  });

  it("reads past a long run of white space in linear time", () => {
    const blanks = " ".repeat(400_000);
    expect(typeHead(`struct${blanks}node *make(void) `)).toBeUndefined();
    expect(typeHead(`struct${blanks}node${blanks}`)?.tag).toBe("node");
  });
});

describe("statementsOf", () => {
  it("ends a statement at its semicolon, and a function at its body", () => {
    const code =
      "int a;\n struct s { int x; } v;\nint f(void) { return 1; }\nint g(void);";
    expect(texts(code)).toEqual([
      "int a;",
      "struct s { int x; } v;",
      "int f(void) { return 1; }",
      "int g(void);",
    ]);
    const [, type, body, prototype] = statementsOf(code, 0, code.length);
    expect(code.slice(type?.open, (type?.close ?? 0) + 1)).toBe("{ int x; }");
    expect(code.charAt(body?.end ?? 0)).toBe("}");
    expect(prototype?.open).toBe(-1);
    expect(prototype?.close).toBe(-1);
  });

  it("reads past an initializer and a second body to the semicolon", () => {
    expect(texts("int t[] = { 1, 2 }; int u;")).toEqual([
      "int t[] = { 1, 2 };",
      "int u;",
    ]);
    expect(texts("struct p { int x; } v = { 1 }; int w;")).toEqual([
      "struct p { int x; } v = { 1 };",
      "int w;",
    ]);
  });

  it("reads through a linkage block and past a stray closing brace", () => {
    expect(texts('extern "C" {\nint a;\n}\nint b;')).toEqual([
      "int a;",
      "int b;",
    ]);
    expect(texts("int a; } int b;")).toEqual(["int a;", "int b;"]);
    expect(texts(";; int a;")).toEqual(["int a;"]);
  });

  it("skips braces inside the literals of a function body", () => {
    const code = "int f(void) { return \"}\"[0] + '{'; }\nint g;";
    expect(texts(code)).toEqual([
      "int f(void) { return \"}\"[0] + '{'; }",
      "int g;",
    ]);
  });

  it("takes a function that returns a struct for a function", () => {
    const code = "struct node *make(void) { return 0; } int z;";
    expect(texts(code)).toEqual([
      "struct node *make(void) { return 0; }",
      "int z;",
    ]);
  });

  it("keeps what was read of a range that is cut off", () => {
    const code = "struct a { int x; int y;";
    const [only, ...more] = statementsOf(code, 0, code.length);
    expect(more).toEqual([]);
    expect(only).toEqual({ start: 0, open: 9, close: 24, end: 24 });
    const inner = statementsOf(code, 10, 24);
    expect(inner.map(({ start, end }) => code.slice(start, end))).toEqual([
      "int x",
      "int y",
    ]);
    expect(texts("int a; int b")).toEqual(["int a;", "int b"]);
    expect(texts("int f(int a; int b;")).toEqual(["int f(int a; int b;"]);
  });
});
