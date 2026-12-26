import { describe, expect, it } from "vitest";

import {
  collapse,
  literalEnd,
  readCHeaderText,
} from "./inventionCHeaderText.js";

describe("readCHeaderText defines", () => {
  it("reads object-like and function-like macros with their lines", () => {
    const text = [
      "#ifndef DEMO_H",
      "#define DEMO_H",
      "#define MAX_ITEMS 16 /* how many */",
      "#  define SHIFTED (1 << 4)\t// one bit",
      "#define SQUARE(x) ((x) * (x))",
      "#define LOG(fmt, ...) printf(fmt, __VA_ARGS__)",
      "#define NOW() clock()",
      "#endif",
    ].join("\n");
    expect(readCHeaderText(text).defines).toEqual([
      { name: "DEMO_H", line: 2, text: "" },
      { name: "MAX_ITEMS", line: 3, text: "16", comment: "how many" },
      { name: "SHIFTED", line: 4, text: "(1 << 4)", comment: "one bit" },
      { name: "SQUARE", line: 5, params: ["x"], text: "((x) * (x))" },
      {
        name: "LOG",
        line: 6,
        params: ["fmt", "..."],
        text: "printf(fmt, __VA_ARGS__)",
      },
      { name: "NOW", line: 7, params: [], text: "clock()" },
    ]);
  });

  it("keeps only a comment that starts after the code of its line", () => {
    const text = [
      "#define A /* in the middle */ 1",
      "#define B 2 /* first */ /* second */",
      "#define C 3 /* spans",
      "             * two lines */",
      "#define D 4 /** doc */",
      "/* above */",
      "#define E 5",
      "#define F 6 //",
    ].join("\n");
    expect(readCHeaderText(text).defines).toEqual([
      { name: "A", line: 1, text: "1" },
      { name: "B", line: 2, text: "2", comment: "first" },
      { name: "C", line: 3, text: "3", comment: "spans two lines" },
      { name: "D", line: 5, text: "4", comment: "doc" },
      { name: "E", line: 7, text: "5" },
      { name: "F", line: 8, text: "6" },
    ]);
  });

  it("joins a line that ends in a backslash and keeps the later line numbers", () => {
    const text =
      "#define MASK (0x1 | \\\n   0x2) /* both */\nint after;\n#define LAST 9\n";
    const { code, defines, lineOf } = readCHeaderText(text);
    expect(defines).toEqual([
      { name: "MASK", line: 1, text: "(0x1 | 0x2)", comment: "both" },
      { name: "LAST", line: 4, text: "9" },
    ]);
    expect(code.split("\n")).toHaveLength(5);
    expect(lineOf(code.indexOf("after"))).toBe(3);
  });

  it("respects literals, and quotes inside comments", () => {
    const text = [
      '#define PATH "/*x*/" // tail',
      '#define ABORT 0x1000 /* Master ack of " */',
      "#define FAILED 0x80 /* We've given up */",
      "#define QUOTE '\"' /* a quote */",
    ].join("\n");
    expect(readCHeaderText(text).defines).toEqual([
      { name: "PATH", line: 1, text: '"/*x*/"', comment: "tail" },
      { name: "ABORT", line: 2, text: "0x1000", comment: 'Master ack of "' },
      { name: "FAILED", line: 3, text: "0x80", comment: "We've given up" },
      { name: "QUOTE", line: 4, text: "'\"'", comment: "a quote" },
    ]);
  });

  it("cuts a long comment at 160 characters", () => {
    const text = `#define LONG 1 /* ${"x".repeat(500)} */`;
    const [define] = readCHeaderText(text).defines;
    expect(define?.comment).toBe("x".repeat(160));
  });

  it("drops every other directive, and a define without a name", () => {
    const text = [
      "#include <a.h>",
      "#if X",
      "#ifdef Y",
      "#elif Z",
      "#else",
      "#endif",
      "#undef X",
      "#pragma once",
      "#error stop",
      "#define",
      "#",
      "int kept;",
    ].join("\n");
    const { code, defines } = readCHeaderText(text);
    expect(defines).toEqual([]);
    expect(code.trim()).toBe("int kept;");
    expect(code.split("\n")).toHaveLength(12);
  });
});

describe("readCHeaderText code and comments", () => {
  it("blanks comments and directive lines and leaves literals alone", () => {
    const text = [
      "int a; /* one */ int b; // two",
      "#include <linux/types.h>",
      'const char *s = "/* not a comment */"; /* real */',
      "char q = '\"'; /* after a quote */",
    ].join("\n");
    const { code, comments } = readCHeaderText(text);
    expect(code.split("\n")).toEqual([
      "int a;   int b;  ",
      " ".repeat(24),
      'const char *s = "/* not a comment */";  ',
      "char q = '\"';  ",
    ]);
    expect(comments.get(code.indexOf("a;") + 2)).toBe("one");
    expect(comments.get(code.indexOf("b;") + 2)).toBe("two");
    expect(comments.get(code.indexOf('*/";') + 4)).toBe("real");
    expect(comments.get(code.indexOf("';") + 2)).toBe("after a quote");
    expect(comments.size).toBe(4);
  });

  it("keeps the line of every offset, also after CRLF and block comments", () => {
    const text =
      "/* a\r\n * b\r\n */\r\nstruct s {\r\n  int x; /* c */\r\n};\r\n";
    const { code, comments, lineOf } = readCHeaderText(text);
    expect(code).not.toContain("\r");
    expect(lineOf(0)).toBe(1);
    expect(lineOf(code.indexOf("struct"))).toBe(4);
    expect(lineOf(code.indexOf("int x"))).toBe(5);
    expect(lineOf(code.length)).toBe(7);
    expect(comments.get(code.indexOf("x;") + 2)).toBe("c");
  });

  it("reads the code of every branch of a conditional", () => {
    const text = "#if A\nint first;\n#else\nint second;\n#endif\n";
    const { code } = readCHeaderText(text);
    expect(collapse(code)).toBe("int first; int second;");
  });

  it("ends a comment that never closes with the text", () => {
    const { code } = readCHeaderText("int a; /* never closed\nint b;\n");
    expect(code).toBe("int a;  \n\n");
  });

  it("ends a literal that never closes with its line", () => {
    const { code } = readCHeaderText("it's /* stay */\nint c; /* kept */\n");
    expect(code).toBe("it's /* stay */\nint c;  \n");
  });

  it("reads an empty text", () => {
    const { code, defines, comments } = readCHeaderText("");
    expect(code).toBe("");
    expect(defines).toEqual([]);
    expect(comments.size).toBe(0);
  });
});

describe("C header text helpers", () => {
  it("collapses white space", () => {
    expect(collapse("  a \t\n b  ")).toBe("a b");
    expect(collapse("")).toBe("");
  });

  it("finds the end of a literal", () => {
    expect(literalEnd('"ab" c', 0)).toBe(4);
    expect(literalEnd('"a\\"b" c', 0)).toBe(6);
    expect(literalEnd("'}' x", 0)).toBe(3);
    expect(literalEnd('"open\nnext"', 0)).toBe(5);
    expect(literalEnd('"open', 0)).toBe(5);
    expect(literalEnd('"\\', 0)).toBe(2);
  });
});
