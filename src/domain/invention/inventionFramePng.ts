import { crc32, deflateSync } from "node:zlib";
import { err, ok, type Result } from "../result.js";
import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";

/** The 8 bytes every PNG begins with. */
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** The largest width or height a PNG header holds. */
const PNG_DIMENSION_MAX = 65_535;
/** Bit depth 8, colour type 2 (RGB); compression, filter and interlace are all 0. */
const BIT_DEPTH = 8;
const COLOR_TYPE_RGB = 2;

/** One chunk: the length of its data, its 4 type letters, the data, then the CRC of type and data. */
const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

/** The 13 data bytes of IHDR: the size as two big-endian numbers, then the fixed fields. */
const ihdrData = (frame: DisplayFrame): Buffer => {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(frame.width, 0);
  data.writeUInt32BE(frame.height, 4);
  data[8] = BIT_DEPTH;
  data[9] = COLOR_TYPE_RGB;
  return data;
};

/** The raw scanlines: for each row a filter byte 0, then the width x 3 bytes of that row. */
const scanlines = (frame: DisplayFrame): Buffer => {
  const row = frame.width * FRAME_CHANNELS;
  const stride = row + 1;
  const raw = Buffer.alloc(stride * frame.height);
  for (let y = 0; y < frame.height; y += 1)
    raw.set(frame.pixels.subarray(y * row, (y + 1) * row), y * stride + 1);
  return raw;
};

/**
 * The PNG of a frame: the signature, the IHDR chunk (8-bit RGB), one IDAT chunk holding the
 * deflate of the scanlines, and IEND. Refused: a frame whose pixels length is not width x
 * height x 3, a width or height of 0, and a width or height above 65535.
 */
export const encodeFramePng = (frame: DisplayFrame): Result<Buffer, string> => {
  const { width, height, pixels } = frame;
  const needed = width * height * FRAME_CHANNELS;
  if (pixels.length !== needed)
    return err(
      `the frame holds ${pixels.length} bytes but ${width}x${height} needs ${needed}`,
    );
  if (width === 0 || height === 0)
    return err(
      `the frame is ${width}x${height}: a PNG needs a width and a height above 0`,
    );
  if (width > PNG_DIMENSION_MAX || height > PNG_DIMENSION_MAX)
    return err(
      `the frame is ${width}x${height}: a PNG width and height are at most ${PNG_DIMENSION_MAX}`,
    );
  const png = Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdrData(frame)),
    chunk("IDAT", deflateSync(scanlines(frame))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return ok(png);
};
