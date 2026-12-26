import { describe, expect, it } from "vitest";

import {
  formatTraceEntry,
  parseRegister,
  parseTraceLine,
  registerOf,
  type TraceEntry,
} from "./inventionRegisterTrace.js";

/** The four lines of the format contract, one of every form. */
const EXAMPLE = [
  "MARK modeset start",
  "W32 bar0+0x70008 0x80000000",
  "R32 bar0+0x70008 -> 0xc0000000 # x12",
  "W32 bar0+0x6014 0x1f & 0xff",
];

/** One parsed line; a refusal or a blank line is an error of the test. */
const entry = (line: string): TraceEntry => {
  const result = parseTraceLine(line);
  if (!result.ok) throw new Error(result.error);
  if (result.value === null) throw new Error(`the line is blank: ${line}`);
  return result.value;
};

const errorOf = (line: string): string => {
  const result = parseTraceLine(line);
  if (result.ok) throw new Error("the line was parsed");
  return result.error;
};

describe("parseTraceLine", () => {
  it("parses every form of the format", () => {
    expect(entry(EXAMPLE[0]!)).toStrictEqual({
      kind: "mark",
      text: "modeset start",
    });
    expect(entry(EXAMPLE[1]!)).toStrictEqual({
      kind: "write",
      width: 32,
      region: "bar0",
      offset: 0x70008,
      value: 0x80000000n,
    });
    expect(entry(EXAMPLE[2]!)).toStrictEqual({
      kind: "read",
      width: 32,
      region: "bar0",
      offset: 0x70008,
      value: 0xc0000000n,
      note: "x12",
    });
    expect(entry(EXAMPLE[3]!)).toStrictEqual({
      kind: "write",
      width: 32,
      region: "bar0",
      offset: 0x6014,
      value: 0x1fn,
      mask: 0xffn,
    });
  });

  it("ignores blank lines, comment lines and a CR at the end", () => {
    for (const line of ["", "   ", "\t", "# a comment", "#"])
      expect(parseTraceLine(line)).toStrictEqual({ ok: true, value: null });
    expect(entry("W32 bar0+0x0 0x1\r")).toStrictEqual({
      kind: "write",
      width: 32,
      region: "bar0",
      offset: 0,
      value: 1n,
    });
    expect(entry("MARK done\r")).toStrictEqual({ kind: "mark", text: "done" });
  });

  it("takes an empty note as no note at all", () => {
    expect(entry("R32 bar0+0x0 -> 0x1 # ")).toStrictEqual({
      kind: "read",
      width: 32,
      region: "bar0",
      offset: 0,
      value: 1n,
    });
  });

  it("reads upper-case hex and leading zeros", () => {
    expect(entry("W32 bar0+0x00AB 0x000000FF")).toStrictEqual({
      kind: "write",
      width: 32,
      region: "bar0",
      offset: 0xab,
      value: 0xffn,
    });
    expect(entry("R32 bar0+0x0 -> 0xC0000000")).toStrictEqual({
      kind: "read",
      width: 32,
      region: "bar0",
      offset: 0,
      value: 0xc0000000n,
    });
  });

  it("accepts a 64-bit value past the safe range of a number", () => {
    expect(entry("W64 bar0+0x0 0xFFFFFFFFFFFFFFFF")).toStrictEqual({
      kind: "write",
      width: 64,
      region: "bar0",
      offset: 0,
      value: 18446744073709551615n,
    });
    expect(entry("R64 bar0+0x0 -> 0x1")).toStrictEqual({
      kind: "read",
      width: 64,
      region: "bar0",
      offset: 0,
      value: 1n,
    });
  });
});

describe("parseTraceLine refusals", () => {
  it("refuses an unknown first word and quotes the line", () => {
    const error = errorOf("X32 bar0+0x0 0x1");
    expect(error).toContain("unknown first word");
    expect(error).toContain('"X32 bar0+0x0 0x1"');
    for (const line of ["W bar0+0x0 0x1", "MARKER start", "bar0+0x0 0x1"])
      expect(errorOf(line)).toContain("unknown first word");
  });

  it("refuses a width that is not 8, 16, 32 or 64", () => {
    expect(errorOf("W24 bar0+0x0 0x1")).toBe(
      'the width is not 8, 16, 32 or 64: "W24 bar0+0x0 0x1"',
    );
    expect(errorOf("R7 bar0+0x0 -> 0x1")).toContain(
      "the width is not 8, 16, 32 or 64",
    );
  });

  it("refuses a region name outside the rule", () => {
    for (const line of [
      "W32 Bar0+0x0 0x1",
      "W32 0bar+0x0 0x1",
      "W32 bar-0x0 0x1",
      "W32 bar0 0x1",
      `W32 ${"b".repeat(17)}+0x0 0x1`,
    ])
      expect(errorOf(line)).toContain("is not a register");
    expect(entry(`W32 ${"b".repeat(16)}+0x0 0x1`)).toStrictEqual({
      kind: "write",
      width: 32,
      region: "b".repeat(16),
      offset: 0,
      value: 1n,
    });
  });

  it("refuses an offset above the safe range of a number", () => {
    expect(errorOf("W32 bar0+0x20000000000000 0x1")).toContain(
      "is above 0x1fffffffffffff",
    );
    expect(errorOf("W32 bar0+0x10000000000000000 0x1")).toContain(
      "is above 0x1fffffffffffff",
    );
  });

  it("refuses a value or a mask that does not fit its width", () => {
    expect(errorOf("W8 bar0+0x0 0x100")).toContain(
      "the value does not fit 8 bits",
    );
    expect(errorOf("W64 bar0+0x0 0x10000000000000000")).toContain(
      "the value does not fit 64 bits",
    );
    expect(errorOf("W8 bar0+0x0 0x1 & 0x100")).toContain(
      "the mask does not fit 8 bits",
    );
    expect(entry("W8 bar0+0x0 0xff & 0xff")).toStrictEqual({
      kind: "write",
      width: 8,
      region: "bar0",
      offset: 0,
      value: 0xffn,
      mask: 0xffn,
    });
  });
});

describe("parseTraceLine refusals of a mark, a note and the spaces", () => {
  it("refuses a MARK with no text or with more than 200 characters", () => {
    expect(errorOf("MARK")).toBe('a MARK needs a text: "MARK"');
    expect(errorOf("MARK    ")).toContain("a MARK needs a text");
    expect(errorOf(`MARK ${"a".repeat(201)}`)).toContain("more than 200");
    expect(entry(`MARK ${"a".repeat(200)}`)).toStrictEqual({
      kind: "mark",
      text: "a".repeat(200),
    });
  });

  it("refuses a note of more than 80 characters", () => {
    expect(errorOf(`R32 bar0+0x0 -> 0x1 # ${"a".repeat(81)}`)).toContain(
      "more than 80",
    );
    expect(entry(`R32 bar0+0x0 -> 0x1 # ${"a".repeat(80)}`)).toStrictEqual({
      kind: "read",
      width: 32,
      region: "bar0",
      offset: 0,
      value: 1n,
      note: "a".repeat(80),
    });
  });

  it("refuses parts that are not one space apart", () => {
    for (const line of [
      "W32  bar0+0x0 0x1",
      "R32 bar0+0x0 ->0x1",
      "W32 bar0+0x0 0x1 0xff",
      "W32 bar0+0x0 0x1 &0xff",
      "W32 bar0+0x0 0x1 extra",
    ])
      expect(errorOf(line)).toContain("the line is not");
  });

  it("refuses a mask on a read", () => {
    expect(errorOf("R32 bar0+0x0 -> 0x1 & 0xff")).toContain(
      "a read takes no mask",
    );
  });

  it("quotes a long refused line cut at 80 characters", () => {
    const error = errorOf(`W32 ${"b".repeat(200)}+0x0 0x1`);
    expect(error).toContain("...");
    expect(error.length).toBeLessThan(200);
  });
});

describe("formatTraceEntry", () => {
  it("prints every form of the format back unchanged", () => {
    for (const line of EXAMPLE)
      expect(formatTraceEntry(entry(line))).toBe(line);
  });

  it("prints upper-case hex and leading zeros in the writer's form", () => {
    expect(formatTraceEntry(entry("W32 bar0+0x00AB 0x000000FF"))).toBe(
      "W32 bar0+0xab 0xff",
    );
    expect(formatTraceEntry(entry("R32 bar0+0x0 -> 0xC0000000"))).toBe(
      "R32 bar0+0x0 -> 0xc0000000",
    );
    expect(formatTraceEntry(entry("W64 bar0+0x0 0xFFFFFFFFFFFFFFFF"))).toBe(
      "W64 bar0+0x0 0xffffffffffffffff",
    );
  });

  it("formats an entry that was never parsed", () => {
    expect(
      formatTraceEntry({
        kind: "write",
        width: 16,
        region: "cfg",
        offset: 0x10,
        value: 0x2n,
        mask: 0x1n,
      }),
    ).toBe("W16 cfg+0x10 0x2 & 0x1");
    expect(
      formatTraceEntry({
        kind: "read",
        width: 8,
        region: "io",
        offset: 0,
        value: 1n,
        note: "x3",
      }),
    ).toBe("R8 io+0x0 -> 0x1 # x3");
  });
});

describe("registerOf and parseRegister", () => {
  it("names a register in the writer's form", () => {
    expect(registerOf({ region: "bar0", offset: 0x70008 })).toBe(
      "bar0+0x70008",
    );
    expect(registerOf({ region: "rom", offset: 0 })).toBe("rom+0x0");
  });

  it("reads a register name with either case and leading zeros", () => {
    const result = parseRegister("bar0+0x000ABC");
    if (!result.ok) throw new Error(result.error);
    expect(result.value).toStrictEqual({ region: "bar0", offset: 0xabc });
  });

  it("refuses a register name outside the rule", () => {
    for (const text of [
      "bar0",
      "bar0+0x",
      "bar0+0xZZ",
      "Bar0+0x1",
      "bar0+0x1+0x2",
      "bar0-0x1",
      `${"b".repeat(17)}+0x1`,
      "",
    ]) {
      const result = parseRegister(text);
      if (result.ok) throw new Error(`the register was read: ${text}`);
      expect(result.error).toContain("is not a register");
    }
    const above = parseRegister("bar0+0x20000000000000");
    if (above.ok) throw new Error("the offset was read");
    expect(above.error).toContain("is above 0x1fffffffffffff");
  });

  it("reads back what it names", () => {
    for (const text of ["bar0+0x70008", "io+0x0", "cfg_1+0xabcdef"]) {
      const result = parseRegister(text);
      if (!result.ok) throw new Error(result.error);
      expect(registerOf(result.value)).toBe(text);
    }
  });
});
