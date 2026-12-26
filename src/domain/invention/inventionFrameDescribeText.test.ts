import { describe, expect, it } from "vitest";

import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import { FRAME_COLOR_LIMIT, summarizeFrame } from "./inventionFrameDescribe.js";
import { describeFrame } from "./inventionFrameDescribeText.js";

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

const quarterColor = (x: number, y: number): number => {
  if (y < 240) return x < 320 ? BLUE : GREEN;
  return x < 320 ? RED : WHITE;
};

/** A 640x480 frame whose four quarters are blue, green, red and white. */
const QUARTERS = frameOf(
  Array.from({ length: 480 }, (_, y) =>
    Array.from({ length: 640 }, (_, x) => quarterColor(x, y)),
  ),
);

describe("describeFrame", () => {
  it("describes a frame of four quarter colors", () => {
    const lines = describeFrame(QUARTERS);
    expect(lines).toHaveLength(18);
    expect(lines[0]).toBe("frame 640x480, 4 colours");
    expect(lines.slice(1, 5)).toEqual([
      "0000ff: 76800 px (25.0%), box 0,0 to 319,239, solid",
      "00ff00: 76800 px (25.0%), box 320,0 to 639,239, solid",
      "ff0000: 76800 px (25.0%), box 0,240 to 319,479, solid",
      "ffffff: 76800 px (25.0%), box 320,240 to 639,479, solid",
    ]);
    expect(lines[5]).toBe(
      "map, 32x12 cells, each the colour of its middle pixel: A 0000ff, B 00ff00, C ff0000, D ffffff, . other",
    );
    expect(lines[6]).toBe(`${"A".repeat(16)}${"B".repeat(16)}`);
  });

  it("maps a frame of 4 columns and 2 rows as a 4x2 map", () => {
    const lines = describeFrame(
      frameOf([
        [RED, RED, BLUE, BLUE],
        [GREEN, GREEN, WHITE, WHITE],
      ]),
    );
    expect(lines).toEqual([
      "frame 4x2, 4 colours",
      "0000ff: 2 px (25.0%), box 2,0 to 3,0, solid",
      "00ff00: 2 px (25.0%), box 0,1 to 1,1, solid",
      "ff0000: 2 px (25.0%), box 0,0 to 1,0, solid",
      "ffffff: 2 px (25.0%), box 2,1 to 3,1, solid",
      "map, 4x2 cells, each the colour of its middle pixel: A 0000ff, B 00ff00, C ff0000, D ffffff, . other",
      "CCAA",
      "BBDD",
    ]);
  });

  it("uses the singular form for a frame of one colour", () => {
    const lines = describeFrame(
      frameOf([
        [RED, RED],
        [RED, RED],
      ]),
    );
    expect(lines).toEqual([
      "frame 2x2, 1 colour",
      "ff0000: 4 px (100.0%), box 0,0 to 1,1, solid",
      "map, 2x2 cells, each the colour of its middle pixel: A ff0000, . other",
      "AA",
      "AA",
    ]);
  });

  it("orders tied palette colors by the lower color number", () => {
    const lines = describeFrame(
      frameOf([
        [RED, BLUE],
        [BLUE, RED],
      ]),
    );
    expect(lines).toEqual([
      "frame 2x2, 2 colours",
      "0000ff: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
      "ff0000: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
      "map, 2x2 cells, each the colour of its middle pixel: A 0000ff, B ff0000, . other",
      "BA",
      "AB",
    ]);
  });

  it("prints the fill of a color scattered over its box", () => {
    const lines = describeFrame(
      frameOf([
        [RED, RED],
        [0x000000, RED],
      ]),
    );
    expect(lines[1]).toBe(
      "ff0000: 3 px (75.0%), box 0,0 to 1,1, 75% of its box",
    );
    expect(lines[2]).toBe("000000: 1 px (25.0%), box 0,1 to 0,1, solid");
  });

  it("prints a whole-number fill without float undershoot", () => {
    const frame = frameOf(
      Array.from({ length: 10 }, (_, r) =>
        Array.from({ length: 10 }, (_, x) =>
          r === 0 || r === 9 || (r === 1 && x < 9) ? RED : 0x000000,
        ),
      ),
    );
    const lines = describeFrame(frame);
    expect(lines[1]).toBe(
      "000000: 71 px (71.0%), box 0,1 to 9,8, 88% of its box",
    );
    expect(lines[2]).toBe(
      "ff0000: 29 px (29.0%), box 0,0 to 9,9, 29% of its box",
    );
  });

  it("puts a ninth color in other colours and a dot in the map", () => {
    const lines = describeFrame(
      frameOf([
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ]),
    );
    expect(lines[0]).toBe("frame 3x3, 9 colours");
    expect(lines[9]).toBe("other colours: 1 px (11.1%), box 2,2 to 2,2");
    expect(lines[10]).toBe(
      "map, 3x3 cells, each the colour of its middle pixel: A 000001, B 000002, C 000003, D 000004, E 000005, F 000006, G 000007, H 000008, . other",
    );
    expect(lines.slice(11)).toEqual(["ABC", "DEF", "GH."]);
  });

  it("caps a frame with more than 4096 colors", () => {
    const frame = frameOf([Array.from({ length: 4097 }, (_, x) => x)]);
    expect(describeFrame(frame)[0]).toBe(
      "frame 4097x1, more than 4096 colours",
    );
    const summary = summarizeFrame(frame);
    expect(summary.capped).toBe(true);
    expect(summary.colors).toBe(FRAME_COLOR_LIMIT);
  });

  it("describes the rest and the map of a capped frame", () => {
    const frame = frameOf(
      Array.from({ length: 2 }, (_, r) =>
        Array.from({ length: 4097 }, (_, x) => r * 4097 + x),
      ),
    );
    const lines = describeFrame(frame);
    expect(lines).toHaveLength(13);
    expect(lines[9]).toBe("other colours: 8186 px (99.9%), box 0,0 to 4096,1");
    expect(lines[10]).toBe(
      "map, 32x2 cells, each the colour of its middle pixel: A 000000, B 000001, C 000002, D 000003, E 000004, F 000005, G 000006, H 000007, . other",
    );
  });

  it("describes a frame with a wrong byte count as one line", () => {
    const short: DisplayFrame = {
      width: 4,
      height: 4,
      pixels: new Uint8Array(6),
    };
    expect(describeFrame(short)).toEqual([
      "the frame holds 6 bytes but 4x4 needs 48",
    ]);
  });
});
