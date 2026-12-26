import { readFile, writeFile } from "node:fs/promises";

import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { parsePpm } from "../domain/invention/inventionFrame.js";
import { checkFrame } from "../domain/invention/inventionFrameCheck.js";
import { describeFrame } from "../domain/invention/inventionFrameDescribeText.js";
import { describeFrameFailures } from "../domain/invention/inventionFrameDiff.js";
import {
  parseFrameExpectation,
  type FrameExpectation,
} from "../domain/invention/inventionFrameExpect.js";
import { encodeFramePng } from "../domain/invention/inventionFramePng.js";
import { err, type Result } from "../domain/result.js";
import type { CliInstance } from "./types.js";

const MAX_PATH_CHARACTERS = 4096;

const DESCRIPTION =
  'Picture of a frame. Usage: invention-frame --ppm build/boot/shot.ppm [--expect tests/boot_shot.frame] [--png build/boot/shot.png]. Reads the binary PPM (P6, maxval 255) such as a QEMU screendump and prints its description in words: the size and color count, one line per palette color with its pixels, share of the frame and box, the colors outside the palette, and a text map. With --expect, reads the frame expectation file and prints one line per failed check, "file:line: message", then the detail of each failed rect and count; the run is ok only when no check fails. With --png, writes the frame as a PNG at that path and prints "wrote <path>" as the last line. The PPM is left as it is. Exits 0 when every check holds and every file could be read or written, or 1 when a check fails or a file cannot be read or written.';

/** What the command was asked to do; every path is 1 to 4096 characters. */
export interface FrameOptions {
  readonly ppm: string;
  readonly expect?: string | undefined;
  readonly png?: string | undefined;
}

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The expectation of a file as given, or why it cannot be read or parsed. */
const readExpectation = async (
  path: string,
): Promise<Result<FrameExpectation, string>> => {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    return err(`${path}: ${reasonOf(cause)}`);
  }
  return parseFrameExpectation(text, path);
};

/**
 * Read and parse the PPM, then describe the frame; with an expectation, print the failures of
 * `checkFrame` and the detail of `describeFrameFailures`; with a png path, write the picture and
 * name it as the last line. A file that cannot be read or written is a line of text and ok false,
 * never a rejection.
 */
export const runFrame = async (
  options: FrameOptions,
): Promise<{ text: string; ok: boolean }> => {
  let bytes: Buffer;
  try {
    bytes = await readFile(options.ppm);
  } catch (cause) {
    return { text: `${options.ppm}: ${reasonOf(cause)}`, ok: false };
  }
  const frame = parsePpm(bytes);
  if (!frame.ok) return { text: `${options.ppm}: ${frame.error}`, ok: false };
  const lines: string[] = [];
  let ok = true;
  if (options.expect !== undefined) {
    const expected = await readExpectation(options.expect);
    if (!expected.ok) return { text: expected.error, ok: false };
    const failures = checkFrame(frame.value, expected.value);
    lines.push(
      ...failures,
      ...describeFrameFailures(frame.value, expected.value),
    );
    if (failures.length > 0) ok = false;
  }
  lines.push(...describeFrame(frame.value));
  if (options.png !== undefined) {
    const picture = encodeFramePng(frame.value);
    if (!picture.ok) {
      lines.push(`${options.png}: ${picture.error}`);
      ok = false;
    } else {
      try {
        await writeFile(options.png, picture.value);
        lines.push(`wrote ${options.png}`);
      } catch (cause) {
        lines.push(`${options.png}: ${reasonOf(cause)}`);
        ok = false;
      }
    }
  }
  return { text: lines.join("\n"), ok };
};

const frameOptions = z.object({
  ppm: z
    .string()
    .min(1)
    .max(MAX_PATH_CHARACTERS)
    .describe("The binary PPM to describe, such as a QEMU screendump"),
  expect: z
    .string()
    .min(1)
    .max(MAX_PATH_CHARACTERS)
    .optional()
    .describe("A frame expectation file; ok only when no check fails"),
  png: z
    .string()
    .min(1)
    .max(MAX_PATH_CHARACTERS)
    .optional()
    .describe("Write the frame as a PNG at this path"),
});

/** Register `invention-frame`, a CLI-only picture of a frame: describe a PPM in words, check it against an expectation, and save it as a PNG. */
export const registerInventionFrameCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionFrame, {
    description: DESCRIPTION,
    options: frameOptions,
    run: ({ options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionFrame, async () => {
        const outcome = await runFrame(options);
        process.stdout.write(`${outcome.text}\n`);
        if (!outcome.ok) process.exitCode ||= 1;
      }),
  });
};
