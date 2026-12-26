import { createHash } from "node:crypto";
import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import type { FrameCheck, FrameExpectation } from "./inventionFrameExpect.js";

/** Most failure lines reported for one frame. */
export const FRAME_MAX_FAILURES = 20;

type Check<K extends FrameCheck["kind"]> = Extract<FrameCheck, { kind: K }>;

/** A color as the six hex digits an expectation file writes. */
const hex = (color: number): string => color.toString(16).padStart(6, "0");

const dimensions = (frame: DisplayFrame): string =>
  `${frame.width}x${frame.height}`;

const within = (tolerance: number): string =>
  tolerance === 0 ? "" : ` within ${tolerance} per channel`;

/** The color of pixel number `index`, counted in row order. A byte the frame lacks reads as 0; checkFrame refuses such a frame before any check. */
const colorOf = (pixels: Uint8Array, index: number): number => {
  const at = index * FRAME_CHANNELS;
  const red = pixels[at] ?? 0;
  const green = pixels[at + 1] ?? 0;
  const blue = pixels[at + 2] ?? 0;
  return (red << 16) | (green << 8) | blue;
};

/** The largest difference between two colors in any one channel. */
const channelGap = (left: number, right: number): number =>
  Math.max(
    Math.abs((left >> 16) - (right >> 16)),
    Math.abs(((left >> 8) & 0xff) - ((right >> 8) & 0xff)),
    Math.abs((left & 0xff) - (right & 0xff)),
  );

const near = (left: number, right: number, tolerance: number): boolean =>
  left === right || channelGap(left, right) <= tolerance;

const sizeFault = (
  check: Check<"size">,
  frame: DisplayFrame,
): string | undefined => {
  if (check.width === frame.width && check.height === frame.height)
    return undefined;
  return `size expected ${check.width} ${check.height} but the frame is ${frame.width} ${frame.height}`;
};

const pixelFault = (
  check: Check<"pixel">,
  frame: DisplayFrame,
  tolerance: number,
): string | undefined => {
  const name = `pixel ${check.x} ${check.y}`;
  if (check.x >= frame.width || check.y >= frame.height)
    return `${name} is outside the ${dimensions(frame)} frame`;
  const found = colorOf(frame.pixels, check.y * frame.width + check.x);
  if (near(found, check.color, tolerance)) return undefined;
  return `${name} expected ${hex(check.color)}${within(tolerance)} but the frame has ${hex(found)}`;
};

const rectFault = (
  check: Check<"rect">,
  frame: DisplayFrame,
  tolerance: number,
): string | undefined => {
  const name = `rect ${check.x} ${check.y} ${check.width} ${check.height}`;
  const right = check.x + check.width;
  const bottom = check.y + check.height;
  if (right > frame.width || bottom > frame.height)
    return `${name} reaches outside the ${dimensions(frame)} frame`;
  let differing = 0;
  let first = "";
  for (let y = check.y; y < bottom; y += 1)
    for (let x = check.x; x < right; x += 1) {
      const found = colorOf(frame.pixels, y * frame.width + x);
      if (near(found, check.color, tolerance)) continue;
      if (differing === 0) first = `pixel ${x} ${y} has ${hex(found)}`;
      differing += 1;
    }
  if (differing === 0) return undefined;
  const total = check.width * check.height;
  return `${name} expected ${hex(check.color)}${within(tolerance)} but ${first} (${differing} of ${total} pixels differ)`;
};

const wantedCount = (min: number, max: number | undefined): string => {
  if (max === undefined) return `at least ${min}`;
  return min === max ? `exactly ${min}` : `${min} to ${max}`;
};

const countFault = (
  check: Check<"count">,
  frame: DisplayFrame,
): string | undefined => {
  const pixels = Math.floor(frame.pixels.length / FRAME_CHANNELS);
  let found = 0;
  for (let index = 0; index < pixels; index += 1)
    if (colorOf(frame.pixels, index) === check.color) found += 1;
  const { min, max } = check;
  if (found >= min && (max === undefined || found <= max)) return undefined;
  return `count ${hex(check.color)} expected ${wantedCount(min, max)} but the frame has ${found}`;
};

const sha256Fault = (
  check: Check<"sha256">,
  frame: DisplayFrame,
): string | undefined => {
  const found = createHash("sha256").update(frame.pixels).digest("hex");
  if (found === check.hex) return undefined;
  return `sha256 expected ${check.hex} but the frame has ${found}`;
};

/** Why one check fails on a frame, or undefined when it holds. */
const fault = (
  check: FrameCheck,
  frame: DisplayFrame,
  tolerance: number,
): string | undefined => {
  if (check.kind === "size") return sizeFault(check, frame);
  if (check.kind === "pixel") return pixelFault(check, frame, tolerance);
  if (check.kind === "rect") return rectFault(check, frame, tolerance);
  if (check.kind === "count") return countFault(check, frame);
  return sha256Fault(check, frame);
};

/**
 * Run every check of an expectation against a frame. Returns the failures in file order, each as
 * `file:line: message` with what was expected and what the frame has, for example
 * `boot_x.frame:3: pixel 10 10 expected ff0000 but the frame has 000000`; none when the frame
 * passes. A pixel or rect outside the frame is a failure, never thrown. At most
 * {@link FRAME_MAX_FAILURES} lines come back: past that, the last line counts the rest. A frame
 * whose pixel bytes do not match its size never passes: it is one failure, and no check is run.
 */
export const checkFrame = (
  frame: DisplayFrame,
  expectation: FrameExpectation,
): string[] => {
  const { file, tolerance } = expectation;
  const needed = frame.width * frame.height * FRAME_CHANNELS;
  if (frame.pixels.length !== needed)
    return [
      `${file}: the frame holds ${frame.pixels.length} bytes but ${dimensions(frame)} needs ${needed}`,
    ];
  const failures = expectation.checks.flatMap((check) => {
    const message = fault(check, frame, tolerance);
    if (message === undefined) return [];
    return [`${file}:${check.line}: ${message}`];
  });
  if (failures.length <= FRAME_MAX_FAILURES) return failures;
  const shown = failures.slice(0, FRAME_MAX_FAILURES - 1);
  const hidden = failures.length - shown.length;
  return [...shown, `${file}: ${hidden} more checks failed`];
};
