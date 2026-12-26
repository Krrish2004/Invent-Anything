import { describe, expect, it } from "vitest";

import {
  declareOnce,
  integerOf,
  nameProblem,
  numberOf,
  quoted,
} from "./inventionRegisterMapWords.js";

describe("quoted", () => {
  it("puts a text in double quotes and cuts a long one at 80 characters", () => {
    expect(quoted("abc")).toBe('"abc"');
    const long = quoted("a".repeat(100));
    expect(long).toContain("...");
    expect(long.length).toBeLessThan(100);
  });
});

describe("nameProblem", () => {
  it("accepts a name of its form within the maximum length", () => {
    expect(nameProblem("lower", "device name", "vgpu")).toBeUndefined();
    expect(nameProblem("upper", "register name", "STATUS")).toBeUndefined();
    expect(nameProblem("lower", "struct name", "hdr", 3)).toBeUndefined();
  });

  it("refuses a name of the wrong case or over the maximum length", () => {
    expect(nameProblem("upper", "register name", "vgpu")).toContain(
      "upper-case C name",
    );
    expect(nameProblem("lower", "device name", "VGPU")).toContain(
      "lower-case C name",
    );
    expect(nameProblem("lower", "device name", "a".repeat(33), 32)).toContain(
      "at most 32 characters",
    );
  });

  it("refuses a C keyword but not its upper-case form", () => {
    expect(nameProblem("lower", "device name", "struct")).toBe(
      "device name struct is a C keyword",
    );
    expect(nameProblem("upper", "register name", "STRUCT")).toBeUndefined();
  });
});

describe("numberOf and integerOf", () => {
  it("reads decimal and hexadecimal numbers up to 64 bits", () => {
    expect(numberOf("0", "value")).toStrictEqual({ ok: true, value: 0n });
    expect(numberOf("255", "value")).toStrictEqual({ ok: true, value: 255n });
    expect(numberOf("0xff", "value")).toStrictEqual({ ok: true, value: 255n });
    expect(numberOf("18446744073709551615", "value")).toStrictEqual({
      ok: true,
      value: (1n << 64n) - 1n,
    });
  });

  it("refuses a leading zero, a bad digit or a number above 64 bits", () => {
    expect(numberOf("007", "value").ok).toBe(false);
    expect(numberOf("0x", "value").ok).toBe(false);
    expect(numberOf("1g", "value").ok).toBe(false);
    expect(numberOf("18446744073709551616", "value")).toStrictEqual({
      ok: false,
      error: "value 18446744073709551616 is above 64 bits",
    });
  });

  it("integerOf reads up to MAX_SAFE_INTEGER and refuses above it", () => {
    expect(integerOf("9007199254740991", "offset")).toStrictEqual({
      ok: true,
      value: 9007199254740991,
    });
    expect(integerOf("9007199254740993", "offset")).toStrictEqual({
      ok: false,
      error: "offset 9007199254740993 is above 9007199254740991",
    });
  });
});

describe("declareOnce", () => {
  it("takes a name once and names the earlier line on a second", () => {
    const declared = new Map<string, number>();
    expect(declareOnce(declared, "register X", 3)).toBeUndefined();
    expect(declareOnce(declared, "register X", 5)).toBe(
      "register X is declared twice (first on line 3)",
    );
  });
});
