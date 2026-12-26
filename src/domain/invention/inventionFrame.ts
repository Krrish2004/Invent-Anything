import { err, ok, type Result } from "../result.js";

/** Bytes per pixel of a frame: red, green, blue. */
export const FRAME_CHANNELS = 3;

/** What a display showed: `pixels` holds 3 bytes per pixel (red, green, blue), rows top to bottom. */
export interface DisplayFrame {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/** `P6`, the magic number of a binary PPM. */
const MAGIC = [0x50, 0x36] as const;
/** The only maxval read: one byte per channel, which is what QEMU writes. */
const MAXVAL = 255;
/** Largest number a header may hold: the format's largest maxval, and wider than any display. */
const HEADER_NUMBER_MAX = 65_535;
/** Bytes QEMU's `screendump` rounds each row up to: it writes whole pixman rows. */
const ROW_ALIGN = 4;

const PADDED_HINT =
  ": QEMU pads each row to a multiple of 4 bytes, so use a display width that is a multiple of 4";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const HASH = 0x23;
const ZERO = 0x30;
const NINE = 0x39;

const isSpace = (byte: number | undefined): boolean =>
  byte === SPACE || byte === TAB || byte === LF || byte === CR;

const isDigit = (byte: number | undefined): byte is number =>
  byte !== undefined && byte >= ZERO && byte <= NINE;

/** The offset of the first CR or LF at or after `start`; the length of `bytes` when there is none. */
const lineEnd = (bytes: Uint8Array, start: number): number => {
  let at = start;
  while (at < bytes.length && bytes[at] !== LF && bytes[at] !== CR) at += 1;
  return at;
};

/**
 * The offset of the first byte at or after `start` that is neither whitespace nor inside a comment.
 * A comment runs from `#` to the end of its line; the line end itself is whitespace.
 */
const skipGap = (bytes: Uint8Array, start: number): number => {
  let at = start;
  while (bytes[at] === HASH || isSpace(bytes[at]))
    at = bytes[at] === HASH ? lineEnd(bytes, at) : at + 1;
  return at;
};

interface HeaderNumber {
  readonly number: number;
  /** The offset after the last digit. */
  readonly end: number;
}

/** The decimal number `name` that follows the whitespace and comments at `start`. */
const headerNumber = (
  bytes: Uint8Array,
  start: number,
  name: string,
): Result<HeaderNumber, string> => {
  const from = skipGap(bytes, start);
  if (from >= bytes.length) return err(`the header ends before the ${name}`);
  let end = from;
  let number = 0;
  for (let byte = bytes[end]; isDigit(byte); byte = bytes[end]) {
    number = number * 10 + (byte - ZERO);
    if (number > HEADER_NUMBER_MAX)
      return err(`the ${name} in the header is above ${HEADER_NUMBER_MAX}`);
    end += 1;
  }
  if (from === start || end === from)
    return err(`malformed header at byte ${from}: expected the ${name}`);
  return ok({ number, end });
};

interface PpmHeader {
  readonly width: number;
  readonly height: number;
  /** The offset of the first pixel byte. */
  readonly data: number;
}

const ppmHeader = (bytes: Uint8Array): Result<PpmHeader, string> => {
  if (bytes.length === 0) return err("the file is empty");
  if (bytes[0] !== MAGIC[0] || bytes[1] !== MAGIC[1])
    return err('not a binary PPM: the file does not start with "P6"');
  const width = headerNumber(bytes, MAGIC.length, "width");
  if (!width.ok) return width;
  const height = headerNumber(bytes, width.value.end, "height");
  if (!height.ok) return height;
  const maxval = headerNumber(bytes, height.value.end, "maxval");
  if (!maxval.ok) return maxval;
  if (maxval.value.number !== MAXVAL)
    return err(
      `maxval must be ${MAXVAL} but the header says ${maxval.value.number}`,
    );
  // As libnetpbm reads it, a comment may touch the maxval; its line end then delimits the pixels.
  const { end } = maxval.value;
  const last = bytes[end] === HASH ? lineEnd(bytes, end) : end;
  if (last >= bytes.length) return err("the file ends before the pixel data");
  if (!isSpace(bytes[last]))
    return err(
      `malformed header at byte ${last}: expected whitespace after the maxval`,
    );
  return ok({
    width: width.value.number,
    height: height.value.number,
    data: last + 1,
  });
};

/** The bytes of pixel data whose rows are each padded to {@link ROW_ALIGN} bytes. */
const paddedBytes = (width: number, height: number): number =>
  Math.ceil((width * FRAME_CHANNELS) / ROW_ALIGN) * ROW_ALIGN * height;

/**
 * Parse a binary PPM image (`P6`, maxval 255), the format QEMU's monitor command `screendump`
 * writes. The header takes whitespace and `#` comments the way libnetpbm reads them: any run of
 * spaces, tabs, CR and LF between the fields, one whitespace byte after the maxval. The pixel data
 * must then be exactly width x height x 3 bytes. `pixels` is a view of `bytes`, not a copy.
 * Data that has the size of padded rows is refused like any other wrong size, and the error names
 * the padding: by QEMU's source, that is what it writes when the width is not a multiple of 4.
 */
export const parsePpm = (bytes: Uint8Array): Result<DisplayFrame, string> => {
  const header = ppmHeader(bytes);
  if (!header.ok) return header;
  const { width, height, data } = header.value;
  if (width === 0 || height === 0)
    return err(`the header gives an empty ${width}x${height} frame`);
  const needed = width * height * FRAME_CHANNELS;
  const found = bytes.length - data;
  if (found !== needed) {
    const hint = found === paddedBytes(width, height) ? PADDED_HINT : "";
    return err(
      `the pixel data is ${found < needed ? "short" : "long"}: ${width}x${height} needs ${needed} bytes but the file has ${found}${hint}`,
    );
  }
  return ok({ width, height, pixels: bytes.subarray(data) });
};
