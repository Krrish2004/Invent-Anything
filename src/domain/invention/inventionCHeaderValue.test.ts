import { describe, expect, it } from "vitest";

import { evaluateCInteger } from "./inventionCHeaderValue.js";

const NAMES = new Map<string, bigint>([
  ["VIRTIO_GPU_MAX_SCANOUTS", 16n],
  ["SHIFT", 3n],
  ["TOO_BIG", 1n << 64n],
]);

const lookup = (name: string): bigint | undefined => NAMES.get(name);

/** The value of an expression that names nothing the lookup knows. */
const value = (text: string): bigint | undefined =>
  evaluateCInteger(text, () => undefined);

describe("evaluateCInteger literals", () => {
  it("reads decimal, hex, octal and binary literals", () => {
    expect(value("16")).toBe(16n);
    expect(value("0")).toBe(0n);
    expect(value("0x0100")).toBe(256n);
    expect(value("0XfF")).toBe(255n);
    expect(value("017")).toBe(15n);
    expect(value("00")).toBe(0n);
    expect(value("0b101")).toBe(5n);
    expect(value("0B11")).toBe(3n);
    expect(value("18446744073709551615")).toBe((1n << 64n) - 1n);
    expect(value("0xffffffffffffffff")).toBe((1n << 64n) - 1n);
  });

  it("reads the u, l and ll suffixes in either order and case", () => {
    const suffixes = [
      "u",
      "U",
      "l",
      "L",
      "ll",
      "LL",
      "ul",
      "UL",
      "uL",
      "lu",
      "LU",
      "ull",
      "ULL",
      "uLL",
      "llu",
      "LLU",
    ];
    for (const suffix of suffixes) {
      expect(value(`7${suffix}`), suffix).toBe(7n);
      expect(value(`0x0f${suffix}`), suffix).toBe(15n);
    }
  });

  it("refuses a literal with a bad digit or a bad suffix", () => {
    const bad = ["08", "019", "0x", "0xg", "0b2", "0b", "1lL", "1uu", "1lul"];
    for (const text of [...bad, "1lll", "1_000", "1x", "12abc"])
      expect(value(text), text).toBeUndefined();
  });

  it("refuses floating, character and string literals", () => {
    const literals = ["1.5", "1.", ".5", "1e3", "1e+3", "0x1p3", "1.0f"];
    for (const text of [...literals, "'a'", "'\\n'", '"x"', '"1"'])
      expect(value(text), text).toBeUndefined();
  });
});

describe("evaluateCInteger operators", () => {
  it("follows the precedence of C and reads parentheses", () => {
    expect(value("(1 << 4) | 3")).toBe(19n);
    expect(value("2 + 3 * 4")).toBe(14n);
    expect(value("(2 + 3) * 4")).toBe(20n);
    expect(value("1ULL << 63")).toBe(1n << 63n);
    expect(value("1 + 2 << 3")).toBe(24n);
    expect(value("1 << 2 + 1")).toBe(8n);
    expect(value("1 | 2 & 3")).toBe(3n);
    expect(value("6 ^ 3 & 5")).toBe(7n);
    expect(value("1 | 6 ^ 2")).toBe(5n);
    expect(value("0x10 >> 2")).toBe(4n);
    expect(value("((2))")).toBe(2n);
  });

  it("takes operators of one level from left to right", () => {
    expect(value("10 - 4 - 3")).toBe(3n);
    expect(value("100 / 10 / 5")).toBe(2n);
    expect(value("100 / 10 * 5")).toBe(50n);
    expect(value("17 % 5 * 2")).toBe(4n);
    expect(value("1 << 2 << 3")).toBe(32n);
    expect(value("256 >> 2 >> 1")).toBe(32n);
  });

  it("divides towards zero, as C does", () => {
    expect(value("7 / 2")).toBe(3n);
    expect(value("-7 / 2")).toBe(-3n);
    expect(value("7 % 3")).toBe(1n);
    expect(value("-7 % 3")).toBe(-1n);
  });

  it("gives negative results", () => {
    expect(value("-5")).toBe(-5n);
    expect(value("(-1)")).toBe(-1n);
    expect(value("2 - 5")).toBe(-3n);
    expect(value("-(1 << 4)")).toBe(-16n);
    expect(value("- -3")).toBe(3n);
    expect(value("+4")).toBe(4n);
    expect(value("3 - -2")).toBe(5n);
    expect(value("-2 * 3")).toBe(-6n);
    expect(value("-9223372036854775808")).toBe(-(1n << 63n));
  });

  it("ignores white space around tokens", () => {
    expect(value("  1 +\t2\n")).toBe(3n);
    expect(value("(1<<4)|3")).toBe(19n);
  });

  it("resolves names through the lookup", () => {
    expect(evaluateCInteger("VIRTIO_GPU_MAX_SCANOUTS", lookup)).toBe(16n);
    expect(evaluateCInteger("(1 << SHIFT) | SHIFT", lookup)).toBe(11n);
    expect(evaluateCInteger("VIRTIO_GPU_MAX_SCANOUTS - 1", lookup)).toBe(15n);
    expect(evaluateCInteger("-SHIFT", lookup)).toBe(-3n);
  });
});

describe("evaluateCInteger refusals", () => {
  it("refuses ~ and !, whose value depends on the target", () => {
    for (const text of ["~0x0fUL", "(~0x0fUL)", "~0", "!1", "1 + ~2", "!0 + 1"])
      expect(value(text), text).toBeUndefined();
  });

  it("refuses casts, sizeof, ?: and comparisons", () => {
    const casts = ["(int)5", "(__u16)1", "(unsigned long)1", "((u32)-1)"];
    const sizes = ["sizeof(int)", "sizeof 4", "sizeof(struct vring_desc) * 2"];
    const tests = ["1 ? 2 : 3", "1 < 2", "2 > 1", "1 == 1", "1 != 2", "1 >= 0"];
    for (const text of [...casts, ...sizes, ...tests, "1 <= 2", "1 && 1"])
      expect(evaluateCInteger(text, lookup), text).toBeUndefined();
  });

  it("refuses a call and a name the lookup does not know", () => {
    const calls = ["F(1)", "__GENMASK(12, 8)", "SHIFT(1)", "_BITUL(3)"];
    for (const text of [...calls, "UNKNOWN", "UNKNOWN + 1", "1 + other"])
      expect(evaluateCInteger(text, lookup), text).toBeUndefined();
  });

  it("refuses division and remainder by zero", () => {
    for (const text of ["1 / 0", "1 % 0", "5 / (2 - 2)", "0 / 0"])
      expect(value(text), text).toBeUndefined();
  });

  it("refuses a shift count below 0 or above 63", () => {
    for (const text of ["1 << -1", "1 >> -1", "1 << 64", "1 >> 64", "0 << 99"])
      expect(value(text), text).toBeUndefined();
    expect(value("1 << 63")).toBe(1n << 63n);
    expect(value("1 >> 63")).toBe(0n);
  });

  it("refuses a shift or a bit operator with a negative operand", () => {
    const shifts = ["-1 << 2", "-1 >> 1", "(0 - 8) >> 1"];
    for (const text of [...shifts, "-1 & 3", "3 & -1", "3 | -1", "1 ^ -1"])
      expect(value(text), text).toBeUndefined();
  });

  it("refuses text left over after the expression, and no expression", () => {
    const cut = ["1 2", "1 +", "(1", "1)", "()", "1 * * 2", "1,2", "1;", "{1}"];
    for (const text of [...cut, "", "   ", "-", "+", "(", ")", "#", "1 = 1"])
      expect(value(text), text).toBeUndefined();
  });

  it("refuses a value below -(2^63) or above 2^64 - 1, also in between", () => {
    const final = ["18446744073709551616", "0xffffffffffffffff + 1", "3 << 63"];
    const between = ["(1 << 63) * 4 / 4", "(0 - 9223372036854775807 - 2) + 5"];
    for (const text of [...final, ...between, "-9223372036854775809"])
      expect(value(text), text).toBeUndefined();
    expect(evaluateCInteger("TOO_BIG", lookup)).toBeUndefined();
    expect(evaluateCInteger("TOO_BIG - TOO_BIG", lookup)).toBeUndefined();
  });

  it("refuses a negative value beside an unsigned literal, which C would wrap", () => {
    const wrapped = ["-1U", "(-1UL)", "1U - 2", "0 - 1ull", "-5 + 1u"];
    for (const text of [...wrapped, "-0x80000000", "-0xffffffff", "-0b1U"])
      expect(value(text), text).toBeUndefined();
    expect(value("2U - 1")).toBe(1n);
    expect(value("-0x7fffffff")).toBe(-2147483647n);
    expect(value("-2147483648")).toBe(-2147483648n);
    expect(value("0x80000000 - 1")).toBe(2147483647n);
  });

  it("refuses an expression too long or too deep, without throwing", () => {
    const nested = (depth: number): string =>
      `${"(".repeat(depth)}1${")".repeat(depth)}`;
    expect(value(nested(200))).toBe(1n);
    expect(value(nested(50_000))).toBeUndefined();
    expect(value(`${"-".repeat(100_000)}1`)).toBeUndefined();
    expect(value(`1${" + 1".repeat(255)}`)).toBe(256n);
    expect(value(`1${" + 1".repeat(256)}`)).toBeUndefined();
  });
});
