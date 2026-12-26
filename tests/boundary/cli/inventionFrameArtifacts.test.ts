import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  frameArtifactText,
  writeFrameArtifacts,
  type FrameArtifactInput,
} from "../../../src/cli/inventionFrameArtifacts.js";
import {
  FRAME_CHANNELS,
  type DisplayFrame,
} from "../../../src/domain/invention/inventionFrame.js";
import { parseFrameExpectation } from "../../../src/domain/invention/inventionFrameExpect.js";
import { readPngHeaderDimensions } from "../../../src/domain/pngHeader.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** A frame of `width` x `height` whose every pixel is `color`, as 0xRRGGBB. */
const solid = (width: number, height: number, color: number): DisplayFrame => {
  const pixels = new Uint8Array(width * height * FRAME_CHANNELS);
  for (let at = 0; at < pixels.length; at += FRAME_CHANNELS) {
    pixels[at] = (color >> 16) & 0xff;
    pixels[at + 1] = (color >> 8) & 0xff;
    pixels[at + 2] = color & 0xff;
  }
  return { width, height, pixels };
};

/** 2x2: red on the diagonal from the top left, blue on the other two pixels. */
const CHECKER: DisplayFrame = {
  width: 2,
  height: 2,
  pixels: Uint8Array.from([
    0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00,
  ]),
};

/** The expectation `lines` gives, reported as shot.frame, or the case fails. */
const expecting = (...lines: string[]) => {
  const parsed = parseFrameExpectation(lines.join("\n"), "shot.frame");
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** The input of a frame at `file`, checked by `pixel 0 0 00ff00`, which red fails. */
const inputOf = (file: string, frame: DisplayFrame): FrameArtifactInput => ({
  name: "shot",
  file,
  frame,
  expectation: expecting("pixel 0 0 00ff00"),
});

describe("writeFrameArtifacts", () => {
  it("writes the PNG and the description beside the screendump path", async () => {
    const dir = await createTestTempDirectory("rea-frame-artifacts-");
    const dump = join(dir, "shot.ppm");
    await writeFile(dump, "the screendump itself");
    const lines = await writeFrameArtifacts(
      inputOf(dump, solid(4, 4, 0xff0000)),
    );
    const png = join(dir, "shot.png");
    const txt = join(dir, "shot.txt");
    expect(lines).toEqual([
      `frame shot: see ${png} (the picture) and ${txt} (what it shows and where it differs)`,
    ]);
    expect(existsSync(png)).toBe(true);
    expect(existsSync(txt)).toBe(true);
    expect(readPngHeaderDimensions(await readFile(png))).toEqual({
      width: 4,
      height: 4,
    });
    const text = await readFile(txt, "utf8");
    expect(text).toContain(
      "shot.frame:1: pixel 0 0 expected 00ff00 but the frame has ff0000",
    );
    expect(text).toContain("frame 4x4, 1 colour");
    expect(await readFile(dump, "utf8")).toBe("the screendump itself");
  });

  it("adds the endings when the screendump path has none", async () => {
    const dir = await createTestTempDirectory("rea-frame-artifacts-");
    const lines = await writeFrameArtifacts(
      inputOf(join(dir, "shot"), solid(4, 4, 0xff0000)),
    );
    const png = join(dir, "shot.png");
    const txt = join(dir, "shot.txt");
    expect(lines).toEqual([
      `frame shot: see ${png} (the picture) and ${txt} (what it shows and where it differs)`,
    ]);
  });

  it("gives the could not write line when the folder does not exist, and never rejects", async () => {
    const dir = await createTestTempDirectory("rea-frame-artifacts-");
    const missing = join(dir, "no", "such", "folder", "shot.ppm");
    const lines = await writeFrameArtifacts(
      inputOf(missing, solid(4, 4, 0xff0000)),
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^frame shot: could not write .*shot\.png: /u);
    expect(lines[1]).toMatch(/^frame shot: could not write .*shot\.txt: /u);
  });

  it("names the written file when the other cannot be written", async () => {
    const dir = await createTestTempDirectory("rea-frame-artifacts-");
    await mkdir(join(dir, "shot.txt"));
    const lines = await writeFrameArtifacts(
      inputOf(join(dir, "shot.ppm"), solid(4, 4, 0xff0000)),
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^frame shot: could not write .*shot\.txt: /u);
    expect(lines[1]).toBe(`frame shot: see ${join(dir, "shot.png")}`);
    const other = await createTestTempDirectory("rea-frame-artifacts-");
    await mkdir(join(other, "shot.png"));
    const mirror = await writeFrameArtifacts(
      inputOf(join(other, "shot.ppm"), solid(4, 4, 0xff0000)),
    );
    expect(mirror).toHaveLength(2);
    expect(mirror[0]).toMatch(/^frame shot: could not write .*shot\.png: /u);
    expect(mirror[1]).toBe(`frame shot: see ${join(other, "shot.txt")}`);
  });

  it("reads an encoder refusal as a PNG that could not be written", async () => {
    const dir = await createTestTempDirectory("rea-frame-artifacts-");
    const lines = await writeFrameArtifacts({
      ...inputOf(join(dir, "shot.ppm"), solid(4, 4, 0xff0000)),
      frame: { width: 0, height: 1, pixels: new Uint8Array(0) },
    });
    expect(lines).toEqual([
      `frame shot: could not write ${join(dir, "shot.png")}: the frame is 0x1: a PNG needs a width and a height above 0`,
      `frame shot: see ${join(dir, "shot.txt")}`,
    ]);
  });
});

describe("frameArtifactText", () => {
  it("describes a failed frame line for line", () => {
    const text = frameArtifactText({
      name: "shot",
      file: "/work/shot.ppm",
      frame: CHECKER,
      expectation: expecting("rect 0 0 2 1 ff0000"),
    });
    expect(text).toBe(
      [
        "frame shot: /work/shot.ppm",
        "",
        "shot.frame:1: rect 0 0 2 1 expected ff0000 but pixel 1 0 has 0000ff (1 of 2 pixels differ)",
        "",
        "shot.frame:1: rect 0 0 2 1: 1 of 2 pixels differ, inside box 1,0 to 1,0; found there: 0000ff 1 px (red and blue are swapped)",
        "",
        "frame 2x2, 2 colours",
        "0000ff: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
        "ff0000: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
        "map, 2x2 cells, each the colour of its middle pixel: A 0000ff, B ff0000, . other",
        "BA",
        "AB",
        "",
      ].join("\n"),
    );
  });

  it("leaves out a group that is empty with its blank line", () => {
    const text = frameArtifactText({
      name: "shot",
      file: "/work/shot.ppm",
      frame: CHECKER,
      expectation: expecting("size 2 2"),
    });
    // The frame passes, so checkFrame and describeFrameFailures are empty: only the description.
    expect(text.split("\n")).toEqual([
      "frame shot: /work/shot.ppm",
      "",
      "frame 2x2, 2 colours",
      "0000ff: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
      "ff0000: 2 px (50.0%), box 0,0 to 1,1, 50% of its box",
      "map, 2x2 cells, each the colour of its middle pixel: A 0000ff, B ff0000, . other",
      "BA",
      "AB",
      "",
    ]);
  });
});
