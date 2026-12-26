import { inflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { readPngHeaderDimensions } from "../pngHeader.js";
import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import { encodeFramePng } from "./inventionFramePng.js";

/** A frame whose pixel at (x, y) has the color `paint` gives, as 0xRRGGBB. */
const frameOf = (
  width: number,
  height: number,
  paint: (x: number, y: number) => number,
): DisplayFrame => {
  const pixels = new Uint8Array(width * height * FRAME_CHANNELS);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const color = paint(x, y);
      const at = (y * width + x) * FRAME_CHANNELS;
      pixels.set([color >> 16, (color >> 8) & 0xff, color & 0xff], at);
    }
  return { width, height, pixels };
};

/** 2x2: red on the diagonal from the top left, blue on the other two pixels. */
const CHECKER = frameOf(2, 2, (x, y) => (x === y ? 0xff0000 : 0x0000ff));

/** The PNG of a frame the tests below never refuse, or the case fails. */
const encode = (frame: DisplayFrame): Buffer => {
  const png = encodeFramePng(frame);
  if (!png.ok) throw new Error(png.error);
  return png.value;
};

/** Why a frame was refused, or the case fails when it was not. */
const errorOf = (frame: DisplayFrame): string => {
  const png = encodeFramePng(frame);
  if (png.ok) throw new Error("the frame was encoded");
  return png.error;
};

interface Chunk {
  readonly type: string;
  readonly data: Buffer;
}

/** Every chunk of a PNG, in file order, read by its length. */
const chunksOf = (png: Buffer): Chunk[] => {
  const found: Chunk[] = [];
  let at = 8;
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    found.push({
      type: png.subarray(at + 4, at + 8).toString("ascii"),
      data: png.subarray(at + 8, at + 8 + length),
    });
    at += 12 + length;
  }
  return found;
};

describe("encodeFramePng", () => {
  it("encodes a 2x2 frame whose header readPngHeaderDimensions reads as 2 and 2", () => {
    const png = encode(CHECKER);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(readPngHeaderDimensions(png)).toEqual({ width: 2, height: 2 });
  });

  it("holds the chunk types IHDR, IDAT and IEND in that order", () => {
    const types = chunksOf(encode(CHECKER)).map((chunk) => chunk.type);
    expect(types).toEqual(["IHDR", "IDAT", "IEND"]);
  });

  it("holds one IDAT that inflates to the scanlines written out by hand", () => {
    const [idat] = chunksOf(encode(CHECKER)).filter(
      (chunk) => chunk.type === "IDAT",
    );
    expect(idat?.type).toBe("IDAT");
    // Row 0: filter 00, then ff0000 and 0000ff; row 1: filter 00, then 0000ff and ff0000.
    expect(inflateSync(idat?.data ?? Buffer.alloc(0)).toString("hex")).toBe(
      "00ff00000000ff000000ffff0000",
    );
  });

  it("ends every PNG with the IEND chunk the format fixes", () => {
    expect(encode(CHECKER).subarray(-12).toString("hex")).toBe(
      "0000000049454e44ae426082",
    );
  });

  it("gives a 1x1 frame the 25-byte IHDR chunk the format fixes", () => {
    const one = frameOf(1, 1, () => 0x616263);
    expect(encode(one).subarray(8, 33).toString("hex")).toBe(
      "0000000d4948445200000001000000010802000000907753de",
    );
  });

  it("encodes the same frame to the same bytes twice", () => {
    const first = encode(CHECKER).toString("hex");
    expect(encode(CHECKER).toString("hex")).toBe(first);
  });

  it("refuses a frame whose pixels length is not width x height x 3", () => {
    expect(errorOf({ width: 2, height: 2, pixels: new Uint8Array(11) })).toBe(
      "the frame holds 11 bytes but 2x2 needs 12",
    );
  });

  it("refuses a frame with a width or a height of 0", () => {
    const empty = new Uint8Array(0);
    expect(errorOf({ width: 0, height: 1, pixels: empty })).toBe(
      "the frame is 0x1: a PNG needs a width and a height above 0",
    );
    expect(errorOf({ width: 1, height: 0, pixels: empty })).toBe(
      "the frame is 1x0: a PNG needs a width and a height above 0",
    );
  });

  it("refuses a frame with a width or a height above 65535", () => {
    const pixels = new Uint8Array(65_536 * 3);
    expect(errorOf({ width: 65_536, height: 1, pixels })).toBe(
      "the frame is 65536x1: a PNG width and height are at most 65535",
    );
    expect(errorOf({ width: 1, height: 65_536, pixels })).toBe(
      "the frame is 1x65536: a PNG width and height are at most 65535",
    );
  });
});
