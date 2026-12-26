import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import type { FrameCheck, FrameExpectation } from "./inventionFrameExpect.js";
import {
  countFrameColors,
  frameColorAt,
  type FrameBox,
  type FrameColor,
  type FrameColorCount,
} from "./inventionFrameDescribe.js";

/** Most failure detail lines reported for one frame. */
export const FRAME_DIFF_MAX_LINES = 20;

type Check<K extends FrameCheck["kind"]> = Extract<FrameCheck, { kind: K }>;

/** A color as the six lowercase hex digits an expectation file writes. */
const hex = (color: number): string => color.toString(16).padStart(6, "0");

/** One channel of a color, as a number 0 to 255. */
const channelAt = (color: number, shift: number): number =>
  (color >> shift) & 0xff;

/** The largest difference in any one color channel between two colors. */
const channelGap = (found: number, expected: number): number => {
  let gap = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const diff = Math.abs(channelAt(found, shift) - channelAt(expected, shift));
    if (diff > gap) gap = diff;
  }
  return gap;
};

/** Whether a found color is right for an expected one: equal, or within tolerance. */
const isRight = (found: number, expected: number, tolerance: number): boolean =>
  found === expected || channelGap(found, expected) <= tolerance;

/** The expected color with its red and blue bytes exchanged. */
const swapChannels = (color: number): number =>
  ((color & 0xff) << 16) | (color & 0xff00) | ((color >> 16) & 0xff);

/** Whether the most common wrong color is the expected one with red and blue exchanged. */
const isSwap = (most: number | undefined, expected: number): boolean =>
  most !== undefined && most === swapChannels(expected) && most !== expected;

/** Whether a rect reaches outside the frame. */
const reachesOutside = (check: Check<"rect">, frame: DisplayFrame): boolean =>
  check.x + check.width > frame.width || check.y + check.height > frame.height;

/** What one pass over a rect finds: how many pixels differ, their box, and their colors. */
interface RectScan {
  readonly differing: number;
  readonly box: FrameBox | undefined;
  readonly wrong: Map<number, number>;
}

const scanRect = (
  frame: DisplayFrame,
  check: Check<"rect">,
  tolerance: number,
): RectScan => {
  let differing = 0;
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  const wrong = new Map<number, number>();
  for (let y = check.y; y < check.y + check.height; y += 1)
    for (let x = check.x; x < check.x + check.width; x += 1) {
      const found = frameColorAt(frame, x, y);
      if (isRight(found, check.color, tolerance)) continue;
      if (differing === 0) {
        left = right = x;
        top = bottom = y;
      } else {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      differing += 1;
      wrong.set(found, (wrong.get(found) ?? 0) + 1);
    }
  if (differing === 0) return { differing, box: undefined, wrong };
  return { differing, box: { left, top, right, bottom }, wrong };
};

/** The wrong colors of a rect with their counts, most first, ties by the lower color. */
const wrongEntries = (wrong: Map<number, number>): [number, number][] =>
  [...wrong.entries()].toSorted((a, b) => b[1] - a[1] || a[0] - b[0]);

/** The detail line for a failing rect, or undefined when it holds or reaches outside. */
const rectDetail = (
  check: Check<"rect">,
  frame: DisplayFrame,
  expectation: FrameExpectation,
): string | undefined => {
  if (reachesOutside(check, frame)) return undefined;
  const scan = scanRect(frame, check, expectation.tolerance);
  const { differing, box, wrong } = scan;
  if (box === undefined) return undefined;
  const entries = wrongEntries(wrong);
  const shown = entries.slice(0, 3);
  const found = shown
    .map(([color, count]) => `${hex(color)} ${count} px`)
    .join(", ");
  const more = entries.length > shown.length ? ", ..." : "";
  const body = `rect ${check.x} ${check.y} ${check.width} ${check.height}: ${differing} of ${check.width * check.height} pixels differ, inside box ${box.left},${box.top} to ${box.right},${box.bottom}; found there: ${found}${more}`;
  const swapped = isSwap(entries[0]?.[0], check.color)
    ? " (red and blue are swapped)"
    : "";
  return `${expectation.file}:${check.line}: ${body}${swapped}`;
};

/** How many pixels of the frame have exactly `color`. */
const countColor = (frame: DisplayFrame, color: number): number => {
  let found = 0;
  for (let y = 0; y < frame.height; y += 1)
    for (let x = 0; x < frame.width; x += 1)
      if (frameColorAt(frame, x, y) === color) found += 1;
  return found;
};

/** The colors of the frame nearest the expected one: smallest channel gap, then more pixels. */
const nearest = (
  others: readonly FrameColor[],
  expected: number,
): FrameColor[] =>
  [...others]
    .toSorted(
      (a, b) =>
        channelGap(a.color, expected) - channelGap(b.color, expected) ||
        b.pixels - a.pixels ||
        a.color - b.color,
    )
    .slice(0, 3);

/** The detail line for a failing count, or undefined when it holds. */
const countDetail = (
  check: Check<"count">,
  frame: DisplayFrame,
  expectation: FrameExpectation,
  colors: () => FrameColorCount,
): string | undefined => {
  const counted = colors();
  const tracked = counted.colors.find((entry) => entry.color === check.color);
  const found = tracked?.pixels ?? countColor(frame, check.color);
  if (found >= check.min && (check.max === undefined || found <= check.max))
    return undefined;
  const head = `count ${hex(check.color)}: the frame has ${found}`;
  const others = counted.colors.filter((entry) => entry.color !== check.color);
  const near = nearest(others, check.color);
  if (near.length === 0) return `${expectation.file}:${check.line}: ${head}`;
  const list = near
    .map(
      (entry) =>
        `${hex(entry.color)} ${entry.pixels} px (off by ${channelGap(entry.color, check.color)})`,
    )
    .join(", ");
  return `${expectation.file}:${check.line}: ${head}; nearest colours in the frame: ${list}`;
};

/** The detail line for a check that fails and has detail, else undefined. */
const detailOf = (
  check: FrameCheck,
  frame: DisplayFrame,
  expectation: FrameExpectation,
  colors: () => FrameColorCount,
): string | undefined => {
  if (check.kind === "rect") return rectDetail(check, frame, expectation);
  if (check.kind === "count")
    return countDetail(check, frame, expectation, colors);
  return undefined;
};

/**
 * More detail for the checks of an expectation that fail on a frame, in file order, each as
 * `file:line: message` as the lines of checkFrame are. No line for a check that holds, a frame
 * with a wrong byte count, a size, pixel or sha256 check, or a rect outside the frame.
 */
export const describeFrameFailures = (
  frame: DisplayFrame,
  expectation: FrameExpectation,
): string[] => {
  const needed = frame.width * frame.height * FRAME_CHANNELS;
  if (frame.pixels.length !== needed) return [];
  let counted: FrameColorCount | undefined;
  const colors = (): FrameColorCount => {
    if (counted === undefined) counted = countFrameColors(frame);
    return counted;
  };
  const lines = expectation.checks.flatMap((check) => {
    const line = detailOf(check, frame, expectation, colors);
    if (line === undefined) return [];
    return [line];
  });
  if (lines.length <= FRAME_DIFF_MAX_LINES) return lines;
  const shown = lines.slice(0, FRAME_DIFF_MAX_LINES - 1);
  const hidden = lines.length - shown.length;
  return [
    ...shown,
    `${expectation.file}: ${hidden} more checks have their detail left out`,
  ];
};
