import { describe, expect, it } from "vitest";
import { MASK, maskLine, type Mode } from "./inventionMutantMask.js";

/** What a hidden stretch of source looks like below: one `~` per character. */
const hidden = (text: string): string => "~".repeat(text.length);

/** Masks rows in order, carrying the mode from one row to the next, and shows `MASK` as `~`. */
const mask = (rows: readonly string[], start: Mode = "code") => {
  let mode = start;
  const shown = rows.map((row) => {
    const scanned = maskLine(row, mode);
    mode = scanned.mode;
    return scanned.masked.replaceAll(MASK, "~");
  });
  return { shown, mode };
};

describe("maskLine", () => {
  it("hides a line comment to the end of the line and keeps the code before it", () => {
    expect(mask(["a = b; // c == d"])).toEqual({
      shown: [`a = b; ${hidden("// c == d")}`],
      mode: "code",
    });
    expect(mask(["v = a and b # or c"]).shown).toEqual([
      `v = a and b ${hidden("# or c")}`,
    ]);
  });

  it("hides a block comment over two lines and returns to code after it", () => {
    expect(maskLine("x = 1; /* start", "code").mode).toBe("block");
    expect(mask(["x = 1; /* start", " end */ y = 2;"])).toEqual({
      shown: [`x = 1; ${hidden("/* start")}`, `${hidden(" end */")} y = 2;`],
      mode: "code",
    });
  });

  it("hides a string with what looks like a comment or a quote inside it", () => {
    expect(mask(['s = "a // b" + c;']).shown).toEqual([
      `s = ${hidden('"a // b"')} + c;`,
    ]);
    expect(mask(['s = "a\\"b" == t;']).shown).toEqual([
      `s = ${hidden('"a\\"b"')} == t;`,
    ]);
    expect(mask(["c = '#';"]).shown).toEqual([`c = ${hidden("'#'")};`]);
  });

  it("ends an unclosed ordinary string at the end of its line", () => {
    expect(mask(['s = "open', "t = 1;"])).toEqual({
      shown: [`s = ${hidden('"open')}`, "t = 1;"],
      mode: "code",
    });
  });

  it("carries a template literal over lines until its closing backtick", () => {
    const open = "`a ${b}";
    const close = "  c == d`";
    expect(maskLine(`const t = ${open}`, "code").mode).toBe("`");
    expect(mask([`const t = ${open}`, `${close} + e;`])).toEqual({
      shown: [`const t = ${hidden(open)}`, `${hidden(close)} + e;`],
      mode: "code",
    });
  });

  it("carries triple quotes over lines, and closes them on one line too", () => {
    const rows = ['"""', "doc a and b", '"""', "ok = 1"];
    expect(maskLine('"""', "code").mode).toBe('"""');
    expect(mask(rows)).toEqual({
      shown: ["~~~", hidden("doc a and b"), "~~~", "ok = 1"],
      mode: "code",
    });
    expect(mask(["x = '''a''' + 1"]).shown).toEqual([
      `x = ${hidden("'''a'''")} + 1`,
    ]);
    expect(mask(["still inside"], "'''").mode).toBe("'''");
  });

  it("keeps every column: the masked line is as long as the line", () => {
    const line = 'if (a == "b") { /* c */ } // d';
    expect(maskLine(line, "code").masked).toHaveLength(line.length);
  });
});
