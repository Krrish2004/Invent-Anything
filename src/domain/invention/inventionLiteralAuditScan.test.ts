import { describe, expect, it } from "vitest";

import { scanCFile } from "./inventionLiteralAuditScan.js";

describe("scanCFile keeps code and comments apart", () => {
  it("blanks a line comment and keeps its text and column", () => {
    const [line] = scanCFile("a // b");
    expect(line?.code).toBe("a     ");
    expect(line?.comments).toEqual([{ text: " b", at: 4 }]);
  });

  it("blanks a block comment on one line", () => {
    const [line] = scanCFile("a /* x */ b");
    expect(line?.code).toBe("a         b");
    expect(line?.comments).toEqual([{ text: " x ", at: 4 }]);
  });

  it("reads a block comment that spans lines as one fragment per line", () => {
    const lines = scanCFile("a /* x\ny */ b");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      code: "a     ",
      comments: [{ text: " x", at: 4 }],
    });
    expect(lines[1]).toEqual({
      code: "     b",
      comments: [{ text: "y ", at: 0 }],
    });
  });

  it("blanks a string literal, quotes and all", () => {
    const [line] = scanCFile(`s = "x";`);
    expect(line?.code).toBe("s =    ;");
    expect(line?.comments).toEqual([]);
  });

  it("blanks a character literal, quotes and all", () => {
    const [line] = scanCFile(`c = 'x';`);
    expect(line?.code).toBe("c =    ;");
    expect(line?.comments).toEqual([]);
  });

  it("does not end a string at a quote it escaped", () => {
    const [line] = scanCFile(`s = "a\\" b"; t = 1;`);
    expect(line?.code.endsWith("t = 1;")).toBe(true);
  });

  it("ends an unterminated string at the line break", () => {
    const lines = scanCFile('s = "abc\nint x = 1;');
    expect(lines).toHaveLength(2);
    expect(lines[1]?.code).toBe("int x = 1;");
  });

  it("splices a string across the line break a backslash ends", () => {
    const lines = scanCFile('s = "abc\\\ndef"; t = 1;');
    expect(lines).toHaveLength(2);
    expect(lines[0]?.code).toBe("s =      ");
    expect(lines[1]?.code).toBe("    ; t = 1;");
  });

  it("leaves preprocessor text in the code, not the comments", () => {
    const [line] = scanCFile("#define REG 0x100");
    expect(line?.code).toBe("#define REG 0x100");
    expect(line?.comments).toEqual([]);
  });
});

describe("scanCFile keeps the columns of the raw line", () => {
  it("gives every line a code of the raw line's length", () => {
    const text = "a // b\nc /* d */ e\nf\ng 'h' i\n";
    const lines = scanCFile(text);
    const raw = text.split("\n").slice(0, -1);
    expect(lines.map((line) => line.code.length)).toEqual(
      raw.map((line) => line.length),
    );
  });

  it("reads a CRLF file as the same lines as an LF file", () => {
    const lf = scanCFile("a = 0x1;\nb = 0x2;\n");
    const crlf = scanCFile("a = 0x1;\r\nb = 0x2;\r\n");
    expect(crlf).toEqual(lf);
  });

  it("marks a line that holds nothing but comments as blank code", () => {
    const block = scanCFile("/* only */")[0];
    const line = scanCFile("// only")[0];
    expect(block?.code.trim()).toBe("");
    expect(line?.code.trim()).toBe("");
    expect(block?.comments).toHaveLength(1);
    expect(line?.comments).toHaveLength(1);
  });
});
