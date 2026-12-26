import { describe, expect, it } from "vitest";

import { FRAME_CHANNELS, parsePpm } from "./inventionFrame.js";

/** A red pixel, then a blue one. */
const RED_BLUE = [255, 0, 0, 0, 0, 255];
const QEMU_HEADER = "P6\n2 1\n255\n";

const ascii = (text: string): number[] =>
  Array.from(text, (character) => character.charCodeAt(0));

/** A PPM file: the header as ASCII text, then the raw data bytes. */
const ppm = (header: string, data: readonly number[]): Uint8Array =>
  Uint8Array.from([...ascii(header), ...data]);

const frameOf = (bytes: Uint8Array) => {
  const result = parsePpm(bytes);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const errorOf = (bytes: Uint8Array): string => {
  const result = parsePpm(bytes);
  if (result.ok) throw new Error("the image was parsed");
  return result.error;
};

/** The pixel bytes parsed from `header` followed by the red and the blue pixel. */
const pixelsOf = (header: string): number[] =>
  Array.from(frameOf(ppm(header, RED_BLUE)).pixels);

describe("parsePpm", () => {
  it("reads the screendump QEMU writes", () => {
    const frame = frameOf(ppm(QEMU_HEADER, RED_BLUE));
    expect(frame.width).toBe(2);
    expect(frame.height).toBe(1);
    expect(Array.from(frame.pixels)).toEqual(RED_BLUE);
  });

  it("keeps the rows in order", () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const frame = frameOf(ppm("P6\n1 4\n255\n", data));
    expect([frame.width, frame.height]).toEqual([1, 4]);
    expect(Array.from(frame.pixels)).toEqual(data);
  });

  it("reads a full display from a Buffer without copying the pixels", () => {
    const header = Buffer.from("P6\n640 480\n255\n", "latin1");
    const bytes = Buffer.concat([header, Buffer.alloc(640 * 480 * 3, 7)]);
    const frame = frameOf(bytes);
    expect([frame.width, frame.height]).toEqual([640, 480]);
    expect(frame.pixels.length).toBe(640 * 480 * FRAME_CHANNELS);
    expect(frame.pixels.buffer).toBe(bytes.buffer);
    expect(frame.pixels[frame.pixels.length - 1]).toBe(7);
  });

  it("accepts spaces, tabs, CR and LF between the header fields", () => {
    expect(pixelsOf("P6 \t2\r\n\n1\t255 ")).toEqual(RED_BLUE);
    expect(pixelsOf("P6\r\n2 1\r\n255\r")).toEqual(RED_BLUE);
  });

  it("takes one whitespace byte after the maxval, so the data may start with whitespace or #", () => {
    const data = [0x0a, 0x20, 0x23, 0x23, 0x0d, 0x09];
    const frame = frameOf(ppm(QEMU_HEADER, data));
    expect(Array.from(frame.pixels)).toEqual(data);
  });

  it("skips # comments between the header fields", () => {
    const header = "P6\n# a test\n2 # width\n#\n1\n# maxval next\n255\n";
    expect(frameOf(ppm(header, RED_BLUE)).width).toBe(2);
    expect(pixelsOf(header)).toEqual(RED_BLUE);
  });

  it("reads a comment that touches the magic number, a size or the maxval as libnetpbm does", () => {
    expect(pixelsOf("P6# magic\n2 1\n255\n")).toEqual(RED_BLUE);
    expect(pixelsOf("P6\n2# width\n1\n255\n")).toEqual(RED_BLUE);
    expect(pixelsOf("P6\n2 1\n255# maxval\n")).toEqual(RED_BLUE);
  });
});

describe("parsePpm refusals", () => {
  it("refuses an empty file", () => {
    expect(errorOf(new Uint8Array(0))).toBe("the file is empty");
  });

  it("refuses a file that does not start with P6", () => {
    const others = ["P3\n1 1\n255\n", "P5\n1 1\n255\n", "p6\n1 1\n255\n"];
    for (const header of [...others, "P", "\u0089PNG\r\n\u001a\n"])
      expect(errorOf(ppm(header, [0, 0, 0]))).toBe(
        'not a binary PPM: the file does not start with "P6"',
      );
  });

  it("refuses a maxval other than 255", () => {
    expect(errorOf(ppm("P6\n1 1\n65535\n", [0, 0, 0, 0, 0, 0]))).toBe(
      "maxval must be 255 but the header says 65535",
    );
    expect(errorOf(ppm("P6\n1 1\n1\n", [0, 0, 0]))).toBe(
      "maxval must be 255 but the header says 1",
    );
    expect(errorOf(ppm("P6\n1 1\n2550\n", [0, 0, 0]))).toBe(
      "maxval must be 255 but the header says 2550",
    );
  });

  it("refuses pixel data that is short or long, with the byte counts", () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const header = "P6\n2 2\n255\n";
    expect(parsePpm(ppm(header, data)).ok).toBe(true);
    expect(errorOf(ppm(header, data.slice(0, 11)))).toBe(
      "the pixel data is short: 2x2 needs 12 bytes but the file has 11",
    );
    expect(errorOf(ppm(header, []))).toBe(
      "the pixel data is short: 2x2 needs 12 bytes but the file has 0",
    );
    expect(errorOf(ppm(header, [...data, 13]))).toBe(
      "the pixel data is long: 2x2 needs 12 bytes but the file has 13",
    );
  });

  it("names QEMU's row padding when the data has the size of rows padded to 4 bytes", () => {
    const hint =
      ": QEMU pads each row to a multiple of 4 bytes, so use a display width that is a multiple of 4";
    expect(errorOf(ppm(QEMU_HEADER, [...RED_BLUE, 0, 0]))).toBe(
      `the pixel data is long: 2x1 needs 6 bytes but the file has 8${hint}`,
    );
    expect(errorOf(ppm("P6\n1 2\n255\n", [1, 2, 3, 0, 4, 5, 6, 0]))).toBe(
      `the pixel data is long: 1x2 needs 6 bytes but the file has 8${hint}`,
    );
  });

  it("does not name the padding for any other wrong size", () => {
    const wide = Array.from({ length: 16 }, () => 0);
    expect(errorOf(ppm(QEMU_HEADER, [...RED_BLUE, 0]))).toBe(
      "the pixel data is long: 2x1 needs 6 bytes but the file has 7",
    );
    expect(errorOf(ppm("P6\n1 2\n255\n", [1, 2, 3, 0]))).toBe(
      "the pixel data is short: 1x2 needs 6 bytes but the file has 4",
    );
    expect(errorOf(ppm("P6\n4 1\n255\n", wide))).toBe(
      "the pixel data is long: 4x1 needs 12 bytes but the file has 16",
    );
    expect(parsePpm(ppm("P6\n4 1\n255\n", wide.slice(0, 12))).ok).toBe(true);
  });

  it("refuses a frame with no pixels", () => {
    expect(errorOf(ppm("P6\n0 4\n255\n", []))).toBe(
      "the header gives an empty 0x4 frame",
    );
    expect(errorOf(ppm("P6\n4 0\n255\n", []))).toBe(
      "the header gives an empty 4x0 frame",
    );
  });

  it("names the field a cut-off header lacks", () => {
    const width = "the header ends before the width";
    const height = "the header ends before the height";
    const maxval = "the header ends before the maxval";
    const data = "the file ends before the pixel data";
    expect(errorOf(ppm("P6", []))).toBe(width);
    expect(errorOf(ppm("P6\n", []))).toBe(width);
    expect(errorOf(ppm("P6\n2", []))).toBe(height);
    expect(errorOf(ppm("P6\n2 1 # cut", []))).toBe(maxval);
    expect(errorOf(ppm("P6\n2 1\n255", []))).toBe(data);
    expect(errorOf(ppm("P6\n2 1\n255# cut", []))).toBe(data);
  });

  it("points at the byte where a header is malformed", () => {
    expect(errorOf(ppm("P6\nwide 1\n255\n", []))).toBe(
      "malformed header at byte 3: expected the width",
    );
    expect(errorOf(ppm("P62 1\n255\n", RED_BLUE))).toBe(
      "malformed header at byte 2: expected the width",
    );
    expect(errorOf(ppm("P6\n2x1\n255\n", RED_BLUE))).toBe(
      "malformed header at byte 4: expected the height",
    );
    expect(errorOf(ppm("P6\n2 -1\n255\n", RED_BLUE))).toBe(
      "malformed header at byte 5: expected the height",
    );
    expect(errorOf(ppm("P6\n2 1\n255x", RED_BLUE))).toBe(
      "malformed header at byte 10: expected whitespace after the maxval",
    );
  });

  it("refuses a header number above 65535", () => {
    expect(errorOf(ppm("P6\n65536 1\n255\n", []))).toBe(
      "the width in the header is above 65535",
    );
    expect(errorOf(ppm(`P6\n1 ${"9".repeat(30)}\n255\n`, []))).toBe(
      "the height in the header is above 65535",
    );
    expect(errorOf(ppm("P6\n65535 1\n255\n", []))).toBe(
      "the pixel data is short: 65535x1 needs 196605 bytes but the file has 0",
    );
  });
});
