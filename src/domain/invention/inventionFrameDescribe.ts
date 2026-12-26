import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";

/** Most colors the palette of a frame description holds. */
export const FRAME_PALETTE_MAX = 8;
/** Most distinct colors countFrameColors tracks; a color first seen past this goes to overflow. */
export const FRAME_COLOR_LIMIT = 4096;
/** Most columns of the text map. */
export const FRAME_MAP_COLUMNS = 32;
/** Most rows of the text map. */
export const FRAME_MAP_ROWS = 12;

/** A box of pixel coordinates, all four inclusive. */
export interface FrameBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** One color of a frame: its value, how many pixels hold it, and the box holding them all. */
export interface FrameColor {
  readonly color: number;
  readonly pixels: number;
  readonly box: FrameBox;
}

/** The color of the pixel at (`x`, `y`) as 0xRRGGBB; a byte the frame lacks reads as 0. */
export const frameColorAt = (
  frame: DisplayFrame,
  x: number,
  y: number,
): number => {
  const { pixels, width } = frame;
  const at = (y * width + x) * FRAME_CHANNELS;
  const red = pixels[at] ?? 0;
  const green = pixels[at + 1] ?? 0;
  const blue = pixels[at + 2] ?? 0;
  return (red << 16) | (green << 8) | blue;
};

/** One tracked color, updated in place while the pixels are scanned. */
interface Tally {
  pixels: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const emptyTally = (): Tally => ({
  pixels: 0,
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
});

/** Add the pixel at (`x`, `y`) to a tally, growing its box to hold it. */
const addPixel = (tally: Tally, x: number, y: number): void => {
  tally.pixels += 1;
  if (tally.pixels === 1) {
    tally.left = tally.right = x;
    tally.top = tally.bottom = y;
  } else {
    tally.left = Math.min(tally.left, x);
    tally.top = Math.min(tally.top, y);
    tally.right = Math.max(tally.right, x);
    tally.bottom = Math.max(tally.bottom, y);
  }
};

const tallyBox = (tally: Tally): FrameBox => ({
  left: tally.left,
  top: tally.top,
  right: tally.right,
  bottom: tally.bottom,
});

/** The colors a frame holds, in the order they were first seen. */
export interface FrameColorCount {
  readonly colors: readonly FrameColor[];
  readonly overflow?: { readonly pixels: number; readonly box: FrameBox };
}

/**
 * One pass over the pixels in row order. At most {@link FRAME_COLOR_LIMIT} distinct colors are
 * tracked, in the order they first appear; a pixel of a color first seen after that is counted in
 * overflow, which has a box of its own.
 */
export const countFrameColors = (frame: DisplayFrame): FrameColorCount => {
  const tallies = new Map<number, Tally>();
  const overflow = emptyTally();
  for (let y = 0; y < frame.height; y += 1)
    for (let x = 0; x < frame.width; x += 1) {
      const color = frameColorAt(frame, x, y);
      const tally = tallies.get(color);
      if (tally !== undefined) addPixel(tally, x, y);
      else if (tallies.size < FRAME_COLOR_LIMIT) {
        const fresh = emptyTally();
        tallies.set(color, fresh);
        addPixel(fresh, x, y);
      } else addPixel(overflow, x, y);
    }
  const colors = [...tallies.entries()].map(([color, tally]) => ({
    color,
    pixels: tally.pixels,
    box: tallyBox(tally),
  }));
  if (overflow.pixels === 0) return { colors };
  return {
    colors,
    overflow: { pixels: overflow.pixels, box: tallyBox(overflow) },
  };
};

/** What a frame holds in brief: its size, its colors, its palette, and the rest. */
export interface FrameSummary {
  readonly width: number;
  readonly height: number;
  readonly colors: number;
  readonly capped: boolean;
  readonly palette: readonly FrameColor[];
  readonly rest?: { readonly pixels: number; readonly box: FrameBox };
}

/** The smallest box that holds both; `left` is undefined while there is no box yet. */
const mergeBox = (left: FrameBox | undefined, right: FrameBox): FrameBox =>
  left === undefined
    ? right
    : {
        left: Math.min(left.left, right.left),
        top: Math.min(left.top, right.top),
        right: Math.max(left.right, right.right),
        bottom: Math.max(left.bottom, right.bottom),
      };

/** The summary of a frame: size, color count, the palette, and the pixels outside it. */
export const summarizeFrame = (frame: DisplayFrame): FrameSummary => {
  const counted = countFrameColors(frame);
  const palette = [...counted.colors]
    .toSorted((a, b) => b.pixels - a.pixels || a.color - b.color)
    .slice(0, FRAME_PALETTE_MAX);
  const held = new Set(palette.map((entry) => entry.color));
  let pixels = 0;
  let box: FrameBox | undefined;
  for (const entry of counted.colors)
    if (!held.has(entry.color)) {
      pixels += entry.pixels;
      box = mergeBox(box, entry.box);
    }
  if (counted.overflow !== undefined) {
    pixels += counted.overflow.pixels;
    box = mergeBox(box, counted.overflow.box);
  }
  const summary: FrameSummary = {
    width: frame.width,
    height: frame.height,
    colors: counted.colors.length,
    capped: counted.overflow !== undefined,
    palette,
  };
  if (box === undefined) return summary;
  return { ...summary, rest: { pixels, box } };
};
