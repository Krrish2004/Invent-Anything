import { describe, expect, it } from "vitest";

import { parseFrameExpectation } from "./inventionFrameExpect.js";

const FILE = "boot_x.frame";

const parsed = (text: string) => {
  const result = parseFrameExpectation(text, FILE);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (text: string): string => {
  const result = parseFrameExpectation(text, FILE);
  if (result.ok) throw new Error("the expectation was parsed");
  return result.error;
};

/** The error of a file whose third line is `line`, after its `boot_x.frame:3: ` prefix. */
const errorAt3 = (line: string): string => {
  const error = errorOf(`# frame\nsize 4 4\n${line}\n`);
  const prefix = `${FILE}:3: `;
  if (!error.startsWith(prefix)) throw new Error(`not line 3: ${error}`);
  return error.slice(prefix.length);
};

describe("parseFrameExpectation", () => {
  it("reads every check with its line number", () => {
    const text = [
      "# the boot screen",
      "size 640 480",
      "",
      "pixel 10 20 ff0000",
      "rect 1 2 320 240 0000ff",
      "count ffffff 100",
      "count 00ff00 5 9",
      `sha256 ${"ab".repeat(32)}`,
    ].join("\n");
    expect(parsed(text)).toStrictEqual({
      file: FILE,
      tolerance: 0,
      checks: [
        { kind: "size", line: 2, width: 640, height: 480 },
        { kind: "pixel", line: 4, x: 10, y: 20, color: 0xff0000 },
        {
          kind: "rect",
          line: 5,
          x: 1,
          y: 2,
          width: 320,
          height: 240,
          color: 0x0000ff,
        },
        { kind: "count", line: 6, color: 0xffffff, min: 100 },
        { kind: "count", line: 7, color: 0x00ff00, min: 5, max: 9 },
        { kind: "sha256", line: 8, hex: "ab".repeat(32) },
      ],
    });
  });

  it("ignores blank lines, comment lines, indentation and CRLF line ends", () => {
    const text = "\r\n  # note\r\n\t pixel\t1   2  00FF7f \r\n\r\n";
    expect(parsed(text).checks).toEqual([
      { kind: "pixel", line: 3, x: 1, y: 2, color: 0x00ff7f },
    ]);
  });

  it("reads the tolerance wherever its line stands, and 0 without one", () => {
    expect(parsed("pixel 0 0 000000").tolerance).toBe(0);
    expect(parsed("tolerance 8\npixel 0 0 000000").tolerance).toBe(8);
    expect(parsed("pixel 0 0 000000\ntolerance 255").tolerance).toBe(255);
    expect(parsed("tolerance 0\nsize 1 1").checks).toHaveLength(1);
  });

  it("stores a sha256 in lowercase", () => {
    const hex = "ab".repeat(32);
    const [check] = parsed(`sha256 ${hex.toUpperCase()}`).checks;
    expect(check).toEqual({ kind: "sha256", line: 1, hex });
  });

  it("takes a count of exactly zero as a check that can fail", () => {
    expect(parsed("count ff0000 0 0").checks).toEqual([
      { kind: "count", line: 1, color: 0xff0000, min: 0, max: 0 },
    ]);
  });
});

describe("parseFrameExpectation errors", () => {
  it("names the file and the line of an unknown check", () => {
    expect(errorOf("size 4 4\n\npixl 1 1 ff0000")).toBe(
      'boot_x.frame:3: unknown check "pixl": write one of size, pixel, rect, count, sha256, tolerance',
    );
    const unknown = ["PIXEL 0 0 ff0000", "constructor 1", "640 480", "="];
    for (const line of unknown)
      expect(errorAt3(line)).toMatch(/^unknown check "/u);
  });

  it("shows the form of a check whose values do not fit it", () => {
    expect(errorAt3("pixel 10 ff0000")).toBe(
      'expected "pixel <x> <y> <rrggbb>" but the line is "pixel 10 ff0000"',
    );
    const bad = [
      "size 640",
      "size 640 480 3",
      "size 640 x",
      "size 1234567890 1",
      "pixel -1 0 ff0000",
      "pixel 1.5 0 ff0000",
      "pixel 0 0 ff00",
      "pixel 0 0 ff00000",
      "pixel 0 0 red",
      "pixel 0 0 0xff0000",
      "rect 0 0 8 8",
      "rect 0 0 8 8 ff0000 1",
      "count ff0000",
      "count ff0000 1 2 3",
      "count 1 ff0000",
      "sha256",
      "sha256 abc",
      `sha256 ${"g".repeat(64)}`,
      "tolerance",
      "tolerance 1 2",
      "tolerance x",
    ];
    for (const line of bad) expect(errorAt3(line)).toContain('expected "');
  });

  it("explains that # only starts a comment line", () => {
    for (const line of ["pixel 0 0 #ff0000", "pixel 0 0 ff0000 # red"])
      expect(errorAt3(line)).toContain("a # may only start a comment line");
  });

  it("refuses values that could never fail or never pass", () => {
    const area = "rect width and height must be at least 1";
    expect(errorAt3("rect 0 0 0 8 ff0000")).toBe(area);
    expect(errorAt3("rect 0 0 8 0 ff0000")).toBe(area);
    expect(errorAt3("count ff0000 0")).toBe(
      "count with min 0 and no max could never fail",
    );
    expect(errorAt3("count ff0000 5 4")).toBe("count max 4 is below min 5");
    expect(errorAt3("tolerance 256")).toBe("tolerance must be at most 255");
  });

  it("refuses a second tolerance line", () => {
    expect(errorOf("tolerance 1\nsize 1 1\ntolerance 2")).toBe(
      "boot_x.frame:3: tolerance is given twice (first on line 1)",
    );
  });

  it("refuses an expectation with no check, because it could never fail", () => {
    for (const text of ["", "\n\n", "# only a comment\n", "tolerance 4\n"])
      expect(errorOf(text)).toBe(
        "boot_x.frame: no check found: the expectation could never fail",
      );
  });

  it("reports the first bad line only", () => {
    expect(errorOf("size 1\npixel 1\n")).toMatch(/^boot_x\.frame:1: /u);
  });

  it("reports a second tolerance line and a later bad line in file order", () => {
    expect(errorOf("tolerance 1\ntolerance 2\npixl 0 0 ff0000")).toBe(
      "boot_x.frame:2: tolerance is given twice (first on line 1)",
    );
    expect(errorOf("tolerance 1\npixl 0 0 ff0000\ntolerance 2")).toMatch(
      /^boot_x\.frame:2: unknown check "pixl"/u,
    );
    expect(errorOf("tolerance 1\ntolerance 2")).toBe(
      "boot_x.frame:2: tolerance is given twice (first on line 1)",
    );
  });

  it("cuts a long line it quotes", () => {
    const error = errorAt3(`pixel ${"9".repeat(500)}`);
    expect(error).toContain("...");
    expect(error.length).toBeLessThan(200);
  });
});
