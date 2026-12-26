import { writeFile } from "node:fs/promises";

import type { DisplayFrame } from "../domain/invention/inventionFrame.js";
import { checkFrame } from "../domain/invention/inventionFrameCheck.js";
import { describeFrame } from "../domain/invention/inventionFrameDescribeText.js";
import { describeFrameFailures } from "../domain/invention/inventionFrameDiff.js";
import type { FrameExpectation } from "../domain/invention/inventionFrameExpect.js";
import { encodeFramePng } from "../domain/invention/inventionFramePng.js";

/** What the boot harness keeps beside a failed screendump: its name, path, frame and checks. */
export interface FrameArtifactInput {
  readonly name: string;
  /** The path of the screendump, `<work folder>/<name>.ppm`. */
  readonly file: string;
  readonly frame: DisplayFrame;
  readonly expectation: FrameExpectation;
}

/** The path of a screendump with its `.ppm` ending replaced by `ending`, or `ending` added. */
const withEnding = (file: string, ending: string): string =>
  file.endsWith(".ppm") ? `${file.slice(0, -4)}${ending}` : `${file}${ending}`;

/** The reason a write failed as a line of text, or null when the file was written. */
const write = async (path: string, data: Buffer): Promise<string | null> => {
  try {
    await writeFile(path, data);
    return null;
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }
};

/**
 * The description of a frame that failed its checks: the frame line first, then the failures of
 * `checkFrame`, the detail of `describeFrameFailures` and the words of `describeFrame`, each
 * group after one blank line, and a group left out with its blank line when it is empty. The
 * text ends with a line end.
 */
export const frameArtifactText = (input: FrameArtifactInput): string => {
  const groups = [
    checkFrame(input.frame, input.expectation),
    describeFrameFailures(input.frame, input.expectation),
    describeFrame(input.frame),
  ];
  const lines = [`frame ${input.name}: ${input.file}`];
  for (const group of groups) if (group.length > 0) lines.push("", ...group);
  return `${lines.join("\n")}\n`;
};

/**
 * Writes the picture of a failed frame beside its screendump and returns the lines that name it:
 * the PNG to the path of the screendump with its `.ppm` ending replaced by `.png` (or `.png`
 * added when the path has no such ending), and the description of `frameArtifactText` to the same
 * path with `.txt`. Never rejects: a file that cannot be written gives
 * `frame <name>: could not write <path>: <reason>`, and a file that could be written is still
 * named in a line `frame <name>: see <path>`. The screendump itself is left alone.
 */
export const writeFrameArtifacts = async (
  input: FrameArtifactInput,
  onWritten?: (file: string) => void,
): Promise<string[]> => {
  const png = withEnding(input.file, ".png");
  const txt = withEnding(input.file, ".txt");
  const picture = encodeFramePng(input.frame);
  const pngProblem = picture.ok
    ? await write(png, picture.value)
    : picture.error;
  const txtProblem = await write(
    txt,
    Buffer.from(frameArtifactText(input), "utf8"),
  );
  const head = `frame ${input.name}`;
  if (pngProblem === null) onWritten?.(png);
  if (txtProblem === null) onWritten?.(txt);
  if (pngProblem === null && txtProblem === null)
    return [
      `${head}: see ${png} (the picture) and ${txt} (what it shows and where it differs)`,
    ];
  const lines: string[] = [];
  if (pngProblem !== null)
    lines.push(`${head}: could not write ${png}: ${pngProblem}`);
  if (txtProblem !== null)
    lines.push(`${head}: could not write ${txt}: ${txtProblem}`);
  if (pngProblem === null) lines.push(`${head}: see ${png}`);
  if (txtProblem === null) lines.push(`${head}: see ${txt}`);
  return lines;
};
