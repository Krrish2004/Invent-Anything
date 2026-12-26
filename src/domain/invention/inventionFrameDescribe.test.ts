import { describe, expect, it } from "vitest";

import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import {
  countFrameColors,
  frameColorAt,
  summarizeFrame,
} from "./inventionFrameDescribe.js";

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

describe("frame colors", () => {
  it("reads the color at the four corners", () => {
    const frame = frameOf([
      [RED, GREEN],
      [BLUE, WHITE],
    ]);
    expect(frameColorAt(frame, 0, 0)).toBe(RED);
    expect(frameColorAt(frame, 1, 0)).toBe(GREEN);
    expect(frameColorAt(frame, 0, 1)).toBe(BLUE);
    expect(frameColorAt(frame, 1, 1)).toBe(WHITE);
  });

  it("reads 0 for a pixel outside the frame", () => {
    const frame = frameOf([
      [RED, BLUE],
      [BLUE, RED],
    ]);
    expect(frameColorAt(frame, 0, 2)).toBe(0);
    expect(frameColorAt(frame, 5, 5)).toBe(0);
  });

  it("keeps the order of first appearance", () => {
    const counted = countFrameColors(
      frameOf([
        [BLUE, RED],
        [GREEN, BLUE],
      ]),
    );
    expect(counted.colors.map((entry) => entry.color)).toEqual([
      BLUE,
      RED,
      GREEN,
    ]);
    expect(counted.overflow).toBeUndefined();
  });

  it("keeps the overflow color and the rest of a capped frame", () => {
    const frame = frameOf([Array.from({ length: 4097 }, (_, x) => x)]);
    expect(countFrameColors(frame).overflow).toEqual({
      pixels: 1,
      box: { left: 4096, top: 0, right: 4096, bottom: 0 },
    });
    expect(summarizeFrame(frame).rest).toEqual({
      pixels: 4089,
      box: { left: 8, top: 0, right: 4096, bottom: 0 },
    });
  });

  it("summarizes the palette and the pixels outside it", () => {
    const summary = summarizeFrame(
      frameOf([
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ]),
    );
    expect(summary.colors).toBe(9);
    expect(summary.capped).toBe(false);
    expect(summary.palette).toHaveLength(8);
    expect(summary.rest).toEqual({
      pixels: 1,
      box: { left: 2, top: 2, right: 2, bottom: 2 },
    });
  });
});
