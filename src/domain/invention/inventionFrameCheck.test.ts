import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import { FRAME_MAX_FAILURES, checkFrame } from "./inventionFrameCheck.js";
import { parseFrameExpectation } from "./inventionFrameExpect.js";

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

/** The failures of the expectation written as `lines`, reported as `boot_x.frame`. */
const frameFailures = (
  frame: DisplayFrame,
  lines: readonly string[],
): string[] => {
  const expectation = parseFrameExpectation(lines.join("\n"), "boot_x.frame");
  if (!expectation.ok) throw new Error(expectation.error);
  return checkFrame(frame, expectation.value);
};

/** 8x4: the left half red, the right half blue. */
const FLAG = frameOf(8, 4, (x) => (x < 4 ? 0xff0000 : 0x0000ff));
/** 8x4: black, but for one green pixel in the last corner. */
const DOT = frameOf(8, 4, (x, y) => (x === 7 && y === 3 ? 0x00ff00 : 0));
const GRAY = frameOf(4, 4, () => 0x808080);
/** One pixel whose three bytes are the text `abc`, a published SHA-256 test vector. */
const ABC = frameOf(1, 1, () => 0x616263);
const ABC_DIGEST =
  "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

describe("checkFrame", () => {
  it("returns no failure when every check holds", () => {
    const failures = frameFailures(FLAG, [
      "size 8 4",
      "pixel 0 0 ff0000",
      "pixel 7 3 0000ff",
      "rect 0 0 4 4 ff0000",
      "rect 4 0 4 4 0000ff",
      "count ff0000 16 16",
      "count 0000ff 1",
      "count 00ff00 0 0",
    ]);
    expect(failures).toEqual([]);
  });

  it("reports a wrong pixel with the file, the line and both colors", () => {
    const black = frameOf(20, 20, () => 0);
    const lines = ["# the red dot", "size 20 20", "pixel 10 10 ff0000"];
    expect(frameFailures(black, lines)).toEqual([
      "boot_x.frame:3: pixel 10 10 expected ff0000 but the frame has 000000",
    ]);
  });

  it("reports a wrong size", () => {
    expect(frameFailures(FLAG, ["size 640 480"])).toEqual([
      "boot_x.frame:1: size expected 640 480 but the frame is 8 4",
    ]);
    expect(frameFailures(FLAG, ["size 8 5", "size 9 4"])).toHaveLength(2);
  });

  it("reports a pixel outside the frame instead of throwing", () => {
    const failures = frameFailures(FLAG, [
      "pixel 8 0 ff0000",
      "pixel 0 4 ff0000",
      "pixel 999999999 999999999 ff0000",
      "pixel 7 3 0000ff",
    ]);
    expect(failures).toEqual([
      "boot_x.frame:1: pixel 8 0 is outside the 8x4 frame",
      "boot_x.frame:2: pixel 0 4 is outside the 8x4 frame",
      "boot_x.frame:3: pixel 999999999 999999999 is outside the 8x4 frame",
    ]);
  });

  it("checks every pixel of a rect and reports the first that differs", () => {
    expect(frameFailures(FLAG, ["rect 0 0 5 4 ff0000"])).toEqual([
      "boot_x.frame:1: rect 0 0 5 4 expected ff0000 but pixel 4 0 has 0000ff (4 of 20 pixels differ)",
    ]);
    expect(frameFailures(DOT, ["rect 0 0 8 4 000000"])).toEqual([
      "boot_x.frame:1: rect 0 0 8 4 expected 000000 but pixel 7 3 has 00ff00 (1 of 32 pixels differ)",
    ]);
    const beside = frameFailures(DOT, [
      "rect 0 0 7 4 000000",
      "rect 0 0 8 3 000000",
      "rect 7 3 1 1 00ff00",
    ]);
    expect(beside).toEqual([]);
  });

  it("reports a rect that reaches outside the frame instead of throwing", () => {
    const failures = frameFailures(FLAG, [
      "rect 4 0 5 4 0000ff",
      "rect 0 0 8 5 ff0000",
      "rect 9 9 1 1 ff0000",
      "rect 0 0 999999999 999999999 ff0000",
      "rect 4 0 4 4 0000ff",
    ]);
    expect(failures).toEqual([
      "boot_x.frame:1: rect 4 0 5 4 reaches outside the 8x4 frame",
      "boot_x.frame:2: rect 0 0 8 5 reaches outside the 8x4 frame",
      "boot_x.frame:3: rect 9 9 1 1 reaches outside the 8x4 frame",
      "boot_x.frame:4: rect 0 0 999999999 999999999 reaches outside the 8x4 frame",
    ]);
  });

  it("fails a frame that holds fewer bytes than its size says, without throwing", () => {
    const short: DisplayFrame = {
      width: 4,
      height: 4,
      pixels: new Uint8Array(6),
    };
    const failures = frameFailures(short, [
      "pixel 3 3 000000",
      "rect 0 0 4 4 000000",
      "count 000000 2 2",
    ]);
    expect(failures).toEqual([
      "boot_x.frame: the frame holds 6 bytes but 4x4 needs 48",
    ]);
  });

  it("fails a frame that holds more bytes than its size says, whatever the checks", () => {
    const extra: DisplayFrame = {
      width: 1,
      height: 1,
      pixels: new Uint8Array(6),
    };
    const mismatch = "boot_x.frame: the frame holds 6 bytes but 1x1 needs 3";
    expect(frameFailures(extra, ["pixel 0 0 000000"])).toEqual([mismatch]);
    const unrelated = frameFailures(extra, ["size 1 1", "count 000000 1"]);
    expect(unrelated).toEqual([mismatch]);
  });
});

describe("checkFrame tolerance", () => {
  it("lets each channel differ by up to the tolerance in pixel and rect checks", () => {
    const failures = frameFailures(GRAY, [
      "tolerance 8",
      "pixel 0 0 888078",
      "rect 0 0 4 4 787888",
    ]);
    expect(failures).toEqual([]);
  });

  it("fails when one channel is past the tolerance, and says so", () => {
    const failures = frameFailures(GRAY, [
      "tolerance 8",
      "pixel 0 0 808089",
      "pixel 0 0 778080",
      "pixel 0 0 808980",
      "rect 0 0 2 2 808089",
    ]);
    expect(failures).toEqual([
      "boot_x.frame:2: pixel 0 0 expected 808089 within 8 per channel but the frame has 808080",
      "boot_x.frame:3: pixel 0 0 expected 778080 within 8 per channel but the frame has 808080",
      "boot_x.frame:4: pixel 0 0 expected 808980 within 8 per channel but the frame has 808080",
      "boot_x.frame:5: rect 0 0 2 2 expected 808089 within 8 per channel but pixel 0 0 has 808080 (4 of 4 pixels differ)",
    ]);
  });

  it("needs the exact color without a tolerance line", () => {
    expect(frameFailures(GRAY, ["pixel 0 0 808081"])).toEqual([
      "boot_x.frame:1: pixel 0 0 expected 808081 but the frame has 808080",
    ]);
  });

  it("counts exact colors only, whatever the tolerance", () => {
    expect(frameFailures(GRAY, ["tolerance 8", "count 808081 1"])).toEqual([
      "boot_x.frame:2: count 808081 expected at least 1 but the frame has 0",
    ]);
  });
});

describe("checkFrame count", () => {
  it("accepts a count inside its range", () => {
    const failures = frameFailures(FLAG, [
      "count ff0000 16",
      "count ff0000 1 16",
      "count ff0000 16 16",
      "count 0000ff 16 99",
      "count 123456 0 0",
    ]);
    expect(failures).toEqual([]);
  });

  it("reports a count below its minimum or above its maximum", () => {
    const failures = frameFailures(FLAG, [
      "count ff0000 17",
      "count ff0000 1 15",
      "count ff0000 3 3",
      "count 00ff00 1 5",
    ]);
    expect(failures).toEqual([
      "boot_x.frame:1: count ff0000 expected at least 17 but the frame has 16",
      "boot_x.frame:2: count ff0000 expected 1 to 15 but the frame has 16",
      "boot_x.frame:3: count ff0000 expected exactly 3 but the frame has 16",
      "boot_x.frame:4: count 00ff00 expected 1 to 5 but the frame has 0",
    ]);
  });

  it("does not match a color across two pixels", () => {
    const green = frameOf(2, 1, () => 0x00ff00);
    expect(frameFailures(green, ["count ff0000 0 0"])).toEqual([]);
    expect(frameFailures(green, ["count 00ff00 2 2"])).toEqual([]);
  });
});

describe("checkFrame sha256", () => {
  it("compares the digest of the raw pixel bytes", () => {
    expect(frameFailures(ABC, [`sha256 ${ABC_DIGEST}`])).toEqual([]);
    const upper = ABC_DIGEST.toUpperCase();
    expect(frameFailures(ABC, [`sha256 ${upper}`])).toEqual([]);
    const flag = createHash("sha256").update(FLAG.pixels).digest("hex");
    expect(frameFailures(FLAG, [`sha256 ${flag}`])).toEqual([]);
  });

  it("reports the digest the frame has", () => {
    const wrong = "0".repeat(64);
    expect(frameFailures(ABC, [`sha256 ${wrong}`])).toEqual([
      `boot_x.frame:1: sha256 expected ${wrong} but the frame has ${ABC_DIGEST}`,
    ]);
  });
});

describe("checkFrame failure limit", () => {
  const black = frameOf(30, 1, () => 0);
  const wrongPixels = (count: number): string[] =>
    Array.from({ length: count }, (_, x) => `pixel ${x} 0 ffffff`);
  const failureAt = (x: number): string =>
    `boot_x.frame:${x + 1}: pixel ${x} 0 expected ffffff but the frame has 000000`;

  it("lists every failure up to the limit", () => {
    const failures = frameFailures(black, wrongPixels(FRAME_MAX_FAILURES));
    expect(failures).toHaveLength(20);
    expect(failures[0]).toBe(failureAt(0));
    expect(failures[19]).toBe(failureAt(19));
  });

  it("returns at most 20 lines and counts the rest in the last one", () => {
    const failures = frameFailures(black, wrongPixels(26));
    expect(failures).toHaveLength(FRAME_MAX_FAILURES);
    expect(failures[18]).toBe(failureAt(18));
    expect(failures[19]).toBe("boot_x.frame: 7 more checks failed");
  });
});
