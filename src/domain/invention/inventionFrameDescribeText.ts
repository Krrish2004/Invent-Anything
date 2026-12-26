import { FRAME_CHANNELS, type DisplayFrame } from "./inventionFrame.js";
import {
  FRAME_COLOR_LIMIT,
  FRAME_MAP_COLUMNS,
  FRAME_MAP_ROWS,
  frameColorAt,
  summarizeFrame,
  type FrameBox,
  type FrameColor,
  type FrameSummary,
} from "./inventionFrameDescribe.js";

/** The pixels of a frame that are not in the palette. */
interface FrameRest {
  readonly pixels: number;
  readonly box: FrameBox;
}

/** A color as the six lowercase hex digits the description prints. */
const hex = (color: number): string => color.toString(16).padStart(6, "0");

/** The number of pixels a box holds. */
const boxArea = (box: FrameBox): number =>
  (box.right - box.left + 1) * (box.bottom - box.top + 1);

/** A share of the frame, with one decimal. */
const percent = (pixels: number, total: number): string =>
  ((pixels / total) * 100).toFixed(1);

/** The letter of the palette color at `index`: A for the first. */
const paletteLetter = (index: number): string =>
  String.fromCharCode(65 + index);

/** The first line of a description: the size and the number of colours. */
const frameLine = (summary: FrameSummary): string => {
  if (summary.capped)
    return `frame ${summary.width}x${summary.height}, more than ${FRAME_COLOR_LIMIT} colours`;
  const kinds = summary.colors === 1 ? "1 colour" : `${summary.colors} colours`;
  return `frame ${summary.width}x${summary.height}, ${kinds}`;
};

/** One palette line: the count, its share of the frame, its box, and how full it is. */
const colorLine = (entry: FrameColor, total: number): string => {
  const area = boxArea(entry.box);
  const { box } = entry;
  const head = `${hex(entry.color)}: ${entry.pixels} px (${percent(entry.pixels, total)}%), box ${box.left},${box.top} to ${box.right},${box.bottom}`;
  return entry.pixels === area
    ? `${head}, solid`
    : `${head}, ${Math.floor((entry.pixels * 100) / area)}% of its box`;
};

/** The line for the pixels that are not in the palette. */
const restLine = (rest: FrameRest, total: number): string =>
  `other colours: ${rest.pixels} px (${percent(rest.pixels, total)}%), box ${rest.box.left},${rest.box.top} to ${rest.box.right},${rest.box.bottom}`;

/** The text map: a header naming the letters, then one line of letters per row. */
const mapLines = (
  frame: DisplayFrame,
  palette: readonly FrameColor[],
): string[] => {
  const columns = Math.min(FRAME_MAP_COLUMNS, frame.width);
  const rows = Math.min(FRAME_MAP_ROWS, frame.height);
  const letters = new Map<number, string>();
  palette.forEach((entry, index) =>
    letters.set(entry.color, paletteLetter(index)),
  );
  const legend = palette
    .map((entry, index) => `${paletteLetter(index)} ${hex(entry.color)}`)
    .join(", ");
  const lines = [
    `map, ${columns}x${rows} cells, each the colour of its middle pixel: ${legend}, . other`,
  ];
  for (let r = 0; r < rows; r += 1) {
    const y = Math.floor(((2 * r + 1) * frame.height) / (2 * rows));
    let row = "";
    for (let c = 0; c < columns; c += 1) {
      const x = Math.floor(((2 * c + 1) * frame.width) / (2 * columns));
      row += letters.get(frameColorAt(frame, x, y)) ?? ".";
    }
    lines.push(row);
  }
  return lines;
};

/**
 * A frame in words: the size and color count, one line per palette color with its box and fill,
 * the colours outside the palette, and a text map. A frame whose pixels length is not width x
 * height x 3 gives a single line naming the mismatch.
 */
export const describeFrame = (frame: DisplayFrame): string[] => {
  const needed = frame.width * frame.height * FRAME_CHANNELS;
  if (frame.pixels.length !== needed)
    return [
      `the frame holds ${frame.pixels.length} bytes but ${frame.width}x${frame.height} needs ${needed}`,
    ];
  const summary = summarizeFrame(frame);
  const total = summary.width * summary.height;
  const lines = [frameLine(summary)];
  for (const entry of summary.palette) lines.push(colorLine(entry, total));
  if (summary.rest !== undefined) lines.push(restLine(summary.rest, total));
  lines.push(...mapLines(frame, summary.palette));
  return lines;
};
