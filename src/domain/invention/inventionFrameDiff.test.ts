import { describe, expect, it } from "vitest";

import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import {
  parseFrameExpectation,
  type FrameExpectation,
} from "./inventionFrameExpect.js";
import {
  FRAME_DIFF_MAX_LINES,
  describeFrameFailures,
} from "./inventionFrameDiff.js";

const RED = 0xff0000;
const BLUE = 0x0000ff;
const GREEN = 0x00ff00;
const WHITE = 0xffffff;

/** A frame in which pixel (c, r) holds the color `rows[r][c]`, as 0xRRGGBB. */
const frameOf = (rows: readonly (readonly number[])[]): DisplayFrame => {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const pixels = new Uint8Array(width * height * FRAME_CHANNELS);
  rows.forEach((row, r) =>
    row.forEach((color, c) => {
      const at = (r * width + c) * FRAME_CHANNELS;
      pixels.set([color >> 16, (color >> 8) & 0xff, color & 0xff], at);
    }),
  );
  return { width, height, pixels };
};

/** The expectation written as `lines`, reported as `boot_x.frame`. */
const expectation = (lines: readonly string[]): FrameExpectation => {
  const result = parseFrameExpectation(lines.join("\n"), "boot_x.frame");
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("describeFrameFailures rect", () => {
  it("reports a rect with a wrong right half by count and box", () => {
    const row = [RED, RED, RED, RED, GREEN, GREEN, GREEN, GREEN];
    const frame = frameOf([row, row, row, row]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 8 4 ff0000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 8 4: 16 of 32 pixels differ, inside box 4,0 to 7,3; found there: 00ff00 16 px",
    ]);
  });

  it("lists the three most common wrong colors", () => {
    const frame = frameOf([[RED, RED, GREEN, BLUE]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 4 1 000000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 4 1: 4 of 4 pixels differ, inside box 0,0 to 3,0; found there: ff0000 2 px, 0000ff 1 px, 00ff00 1 px",
    ]);
  });

  it("adds an ellipsis when there are more wrong colors", () => {
    const frame = frameOf([[RED, RED, GREEN, BLUE, WHITE]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 5 1 000000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 5 1: 5 of 5 pixels differ, inside box 0,0 to 4,0; found there: ff0000 2 px, 0000ff 1 px, 00ff00 1 px, ...",
    ]);
  });

  it("applies the tolerance to a rect", () => {
    const gray = frameOf(
      Array.from({ length: 4 }, () =>
        Array.from({ length: 4 }, () => 0x808080),
      ),
    );
    expect(
      describeFrameFailures(
        gray,
        expectation(["tolerance 16", "rect 0 0 4 4 808089"]),
      ),
    ).toEqual([]);
    expect(
      describeFrameFailures(
        gray,
        expectation(["tolerance 8", "rect 0 0 4 4 808089"]),
      ),
    ).toEqual([
      "boot_x.frame:2: rect 0 0 4 4: 16 of 16 pixels differ, inside box 0,0 to 3,3; found there: 808080 16 px",
    ]);
  });

  it("hints when the wrong color is the expected one with red and blue swapped", () => {
    const frame = frameOf([[RED, BLUE]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 2 1 ff0000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 2 1: 1 of 2 pixels differ, inside box 1,0 to 1,0; found there: 0000ff 1 px (red and blue are swapped)",
    ]);
  });

  it("does not hint for a wrong color that is not the swap", () => {
    const frame = frameOf([[RED, GREEN]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 2 1 ff0000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 2 1: 1 of 2 pixels differ, inside box 1,0 to 1,0; found there: 00ff00 1 px",
    ]);
  });

  it("hints when the swap is the most common of several wrong colors", () => {
    const frame = frameOf([[GREEN, BLUE, BLUE]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 3 1 ff0000"])),
    ).toEqual([
      "boot_x.frame:1: rect 0 0 3 1: 3 of 3 pixels differ, inside box 0,0 to 2,0; found there: 0000ff 2 px, 00ff00 1 px (red and blue are swapped)",
    ]);
  });
});

describe("describeFrameFailures count", () => {
  it("reports a failing count with the nearest colors", () => {
    const frame = frameOf([[RED, RED, GREEN, BLUE]]);
    expect(
      describeFrameFailures(frame, expectation(["count ff0000 1 1"])),
    ).toEqual([
      "boot_x.frame:1: count ff0000: the frame has 2; nearest colours in the frame: 0000ff 1 px (off by 255), 00ff00 1 px (off by 255)",
    ]);
  });

  it("ends a failing count after the count when the frame holds no other color", () => {
    const frame = frameOf([[RED, RED]]);
    expect(
      describeFrameFailures(frame, expectation(["count ff0000 5"])),
    ).toEqual(["boot_x.frame:1: count ff0000: the frame has 2"]);
  });

  it("counts a color the frame does not track", () => {
    const frame = frameOf([Array.from({ length: 4097 }, (_, x) => x)]);
    expect(
      describeFrameFailures(frame, expectation(["count 001000 2"])),
    ).toEqual([
      "boot_x.frame:1: count 001000: the frame has 1; nearest colours in the frame: 000f00 1 px (off by 1), 000f01 1 px (off by 1), 000e00 1 px (off by 2)",
    ]);
  });

  it("gives no line for a count that holds through its max", () => {
    const frame = frameOf([[RED, RED]]);
    expect(
      describeFrameFailures(frame, expectation(["count ff0000 1 2"])),
    ).toEqual([]);
  });
});

describe("describeFrameFailures lines without detail", () => {
  it("gives no line for a rect that holds", () => {
    const frame = frameOf([[RED, BLUE]]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 1 1 ff0000"])),
    ).toEqual([]);
  });

  it("gives no line for size, pixel, sha256 or an outside rect", () => {
    const frame = frameOf([[RED, BLUE]]);
    expect(describeFrameFailures(frame, expectation(["size 1 1"]))).toEqual([]);
    expect(
      describeFrameFailures(frame, expectation(["pixel 0 0 000000"])),
    ).toEqual([]);
    expect(
      describeFrameFailures(frame, expectation([`sha256 ${"0".repeat(64)}`])),
    ).toEqual([]);
    expect(
      describeFrameFailures(frame, expectation(["rect 0 0 5 1 ff0000"])),
    ).toEqual([]);
  });

  it("gives no line for a frame with a wrong byte count", () => {
    const short: DisplayFrame = {
      width: 2,
      height: 1,
      pixels: new Uint8Array(2),
    };
    expect(
      describeFrameFailures(short, expectation(["rect 0 0 2 1 ff0000"])),
    ).toEqual([]);
  });
});

describe("describeFrameFailures limit and prefix", () => {
  it("limits the detail to 20 lines", () => {
    const frame = frameOf([[RED, BLUE, GREEN, WHITE]]);
    const checks = Array.from(
      { length: 26 },
      (_, i) => `rect ${i % 4} 0 1 1 000000`,
    );
    const lines = describeFrameFailures(frame, expectation(checks));
    expect(lines).toHaveLength(FRAME_DIFF_MAX_LINES);
    expect(lines[19]).toBe(
      "boot_x.frame: 7 more checks have their detail left out",
    );
  });

  it("returns the twentieth line and no summary at the limit", () => {
    const frame = frameOf([[RED, BLUE, GREEN, WHITE]]);
    const checks = Array.from(
      { length: FRAME_DIFF_MAX_LINES },
      (_, i) => `rect ${i % 4} 0 1 1 000000`,
    );
    const lines = describeFrameFailures(frame, expectation(checks));
    expect(lines).toHaveLength(FRAME_DIFF_MAX_LINES);
    expect(lines[19]).toBe(
      "boot_x.frame:20: rect 3 0 1 1: 1 of 1 pixels differ, inside box 3,0 to 3,0; found there: ffffff 1 px",
    );
  });

  it("starts every line with the file and the line of its check", () => {
    const frame = frameOf([[RED, BLUE]]);
    const result = parseFrameExpectation(
      "rect 0 0 2 1 000000\ncount 00ff00 1",
      "my.frame",
    );
    if (!result.ok) throw new Error(result.error);
    expect(describeFrameFailures(frame, result.value)).toEqual([
      "my.frame:1: rect 0 0 2 1: 2 of 2 pixels differ, inside box 0,0 to 1,0; found there: 0000ff 1 px, ff0000 1 px",
      "my.frame:2: count 00ff00: the frame has 0; nearest colours in the frame: 0000ff 1 px (off by 255), ff0000 1 px (off by 255)",
    ]);
  });
});
