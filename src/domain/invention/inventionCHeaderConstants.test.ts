import { describe, expect, it } from "vitest";

import {
  readEnumerators,
  readMacros,
  startConstants,
  type CConstants,
  type CHeaderMacro,
} from "./inventionCHeaderConstants.js";
import { readCHeaderText } from "./inventionCHeaderText.js";

const EVERY_LINE = Number.POSITIVE_INFINITY;

const constantsOf = (text: string): CConstants =>
  startConstants(readCHeaderText(text).defines);

/** The macros of a header text, every one read. */
const macrosOf = (text: string): readonly CHeaderMacro[] => {
  const constants = constantsOf(text);
  readMacros(constants, EVERY_LINE);
  return constants.macros;
};

/** The enumerators of an enum body given as its whole code. */
const enumeratorsOf = (constants: CConstants, body: string) =>
  readEnumerators(constants, body, 0, body.length);

describe("readMacros", () => {
  it("gives a value to an object-like macro whose text it can decide", () => {
    const text = [
      "#define GUARD_H",
      "#define COUNT 16",
      "#define OFFSET 0x04",
      "#define FLAG (1 << 3)",
      "#define BOTH (COUNT | FLAG)",
      "#define MASK (~0x0fUL)",
      "#define VER(h) ((h >> 16) & 0xf)",
      '#define NAME "demo"',
    ].join("\n");
    expect(macrosOf(text)).toEqual([
      { name: "GUARD_H", line: 1, text: "" },
      { name: "COUNT", line: 2, text: "16", value: 16n },
      { name: "OFFSET", line: 3, text: "0x04", value: 4n },
      { name: "FLAG", line: 4, text: "(1 << 3)", value: 8n },
      { name: "BOTH", line: 5, text: "(COUNT | FLAG)", value: 24n },
      { name: "MASK", line: 6, text: "(~0x0fUL)" },
      { name: "VER", line: 7, params: ["h"], text: "((h >> 16) & 0xf)" },
      { name: "NAME", line: 8, text: '"demo"' },
    ]);
  });

  it("knows only the macros defined earlier", () => {
    expect(macrosOf("#define EARLY LATER\n#define LATER 1\n")).toEqual([
      { name: "EARLY", line: 1, text: "LATER" },
      { name: "LATER", line: 2, text: "1", value: 1n },
    ]);
  });

  it("gives no value to a name defined twice with different texts", () => {
    const text = [
      "#define TWICE 1",
      "#define USES_EARLY TWICE",
      "#define TWICE 2",
      "#define USES_LATE (TWICE + 1)",
      "#define SAME 4",
      "#define SAME 4",
      "#define USES_SAME (SAME * 2)",
    ].join("\n");
    expect(macrosOf(text)).toEqual([
      { name: "TWICE", line: 1, text: "1" },
      { name: "USES_EARLY", line: 2, text: "TWICE" },
      { name: "TWICE", line: 3, text: "2" },
      { name: "USES_LATE", line: 4, text: "(TWICE + 1)" },
      { name: "SAME", line: 5, text: "4", value: 4n },
      { name: "SAME", line: 6, text: "4", value: 4n },
      { name: "USES_SAME", line: 7, text: "(SAME * 2)", value: 8n },
    ]);
  });

  it("reads the macros before a line, and each one once", () => {
    const constants = constantsOf("#define A 1\n#define B 2\n#define C 3\n");
    readMacros(constants, 3);
    expect(constants.macros.map(({ name }) => name)).toEqual(["A", "B"]);
    readMacros(constants, 3);
    expect(constants.macros).toHaveLength(2);
    readMacros(constants, EVERY_LINE);
    expect(constants.macros.map(({ name }) => name)).toEqual(["A", "B", "C"]);
  });

  it("lets a macro take the value of an enumerator, or hide it", () => {
    const text = [
      "#define STATE (~0U)",
      "#define COPY STATE",
      "#define SELF SELF",
      "#define TWO (SELF + 1)",
    ].join("\n");
    const constants = constantsOf(text);
    enumeratorsOf(constants, "STATE = 5, SELF = 1");
    readMacros(constants, EVERY_LINE);
    expect(constants.macros).toEqual([
      { name: "STATE", line: 1, text: "(~0U)" },
      { name: "COPY", line: 2, text: "STATE" },
      { name: "SELF", line: 3, text: "SELF", value: 1n },
      { name: "TWO", line: 4, text: "(SELF + 1)", value: 2n },
    ]);
  });
});

describe("readEnumerators", () => {
  it("counts on from each initializer it can decide", () => {
    const constants = constantsOf("#define BASE 0x10\n");
    readMacros(constants, EVERY_LINE);
    const body =
      "A = 0x0100,\n B,\n C,\n D = 0x0200, E, F = BASE + 1, G, H = sizeof(int), I, J = 7, K,";
    expect(enumeratorsOf(constants, body)).toEqual([
      { name: "A", text: "0x0100", value: 256n },
      { name: "B", value: 257n },
      { name: "C", value: 258n },
      { name: "D", text: "0x0200", value: 512n },
      { name: "E", value: 513n },
      { name: "F", text: "BASE + 1", value: 17n },
      { name: "G", value: 18n },
      { name: "H", text: "sizeof(int)" },
      { name: "I" },
      { name: "J", text: "7", value: 7n },
      { name: "K", value: 8n },
    ]);
    expect(constants.known.get("G")).toBe(18n);
    expect(constants.known.has("I")).toBe(false);
  });

  it("starts at 0 and lets an enumerator name the ones before it", () => {
    const constants = constantsOf("");
    const body = "ZERO, SHIFT = 3, MASK = (1 << SHIFT) - 1, NEXT";
    expect(enumeratorsOf(constants, body)).toEqual([
      { name: "ZERO", value: 0n },
      { name: "SHIFT", text: "3", value: 3n },
      { name: "MASK", text: "(1 << SHIFT) - 1", value: 7n },
      { name: "NEXT", value: 8n },
    ]);
  });

  it("stays inside its range and ignores a trailing comma", () => {
    const code = "enum e { A, B, };";
    const from = code.indexOf("{") + 1;
    const limit = code.indexOf("}");
    expect(readEnumerators(constantsOf(""), code, from, limit)).toEqual([
      { name: "A", value: 0n },
      { name: "B", value: 1n },
    ]);
    expect(enumeratorsOf(constantsOf(""), "")).toEqual([]);
  });

  it("loses count after a part it cannot read", () => {
    const body = "A, B __deprecated, C, D = 4, E";
    expect(enumeratorsOf(constantsOf(""), body)).toEqual([
      { name: "A", value: 0n },
      { name: "C" },
      { name: "D", text: "4", value: 4n },
      { name: "E", value: 5n },
    ]);
  });
});
