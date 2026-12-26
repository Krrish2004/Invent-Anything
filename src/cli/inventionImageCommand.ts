import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { withCommandCancellation } from "./commandCancellation.js";
import {
  buildGuestImage,
  type ImageBuildOptions,
} from "./inventionImageBuild.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const COMMAND = CLI_COMMANDS.inventionImage;
const DEFAULT_WORK_DIR = "build/img";
const DEFAULT_COMPILER = "cc";
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 3_600_000;
const MAX_PATH_CHARACTERS = 4096;

/** A path option; each option gets a schema of its own. */
const pathOption = () => z.string().min(1).max(MAX_PATH_CHARACTERS);

/** The outcome of one call. A command Node refuses outright is a failure line too, not a crash. */
const outcomeOf = async (
  options: ImageBuildOptions,
): Promise<{ readonly text: string; readonly ok: boolean }> => {
  try {
    return await buildGuestImage(options);
  } catch (cause) {
    if (!(cause instanceof Error)) throw cause;
    return { text: `image failed: ${cause.message}`, ok: false };
  }
};

/** Register `invention-image`, a CLI-only builder of the guest image of a kernel boot test: user programs compiled and packed with files into one cpio archive. */
export const registerInventionImageCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(COMMAND, {
    description:
      'Guest image builder for a kernel boot test, with no shell. Usage: invention-image --manifest tests/boot_x.image --out build/img/x.cpio [--work-dir build/img] [--cc cc] [--timeout-ms 120000] [--cwd .]. Reads the manifest, one entry per line: "program <guest path> <source> [<source> ...]" compiles and links the sources (.c, .S or .s) into one static program of the guest, "file <guest path> <workspace path>" copies a file as it is, "cflags <word> [<word> ...]" replaces the default compiler flags (those of the i386 kernel workspace, freestanding and static, with user and src as include folders), and "ldscript <path>" names the linker script (default user/user.ld). Blank lines and lines that start with # are skipped; words are split at white space, with no quoting. A guest path starts with one slash; every other path is relative to the working directory, where the compiler runs. Writes one cpio archive in the newc format, which QEMU takes as the initrd of the kernel: a record for each folder before its first file, the entries in name order, the programs executable, every owner and time stamp 0, so the same input gives the same bytes. Prints one "image ok:" line with the number of entries, the size and the sha256 and exits 0, or "image failed:" lines with the manifest line at fault and the last words of the compiler and exits 1. A failed build leaves no archive.',
    options: z.object({
      manifest: pathOption().describe(
        "The image manifest, such as tests/boot_x.image",
      ),
      out: pathOption().describe("Where the cpio archive is written"),
      workDir: pathOption()
        .default(DEFAULT_WORK_DIR)
        .describe(
          "Where the linked programs go, each as program-<manifest line>.elf (default build/img)",
        ),
      cc: pathOption()
        .default(DEFAULT_COMPILER)
        .describe(
          "The compiler, which links too: a program name or a path (default cc)",
        ),
      // Decimal digits only, like every numeric CLI input (no 0x10 or 1e3).
      timeoutMs: cliDecimalField(
        z.int().min(1).max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
      ).describe(
        "Time limit of one compiler run in milliseconds (default 120000)",
      ),
      cwd: pathOption()
        .optional()
        .describe(
          "Working directory: every path is relative to it and the compiler runs there (default: .)",
        ),
    }),
    run: ({ options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, COMMAND, async () => {
          const outcome = await outcomeOf({ ...options, signal });
          process.stdout.write(`${outcome.text}\n`);
          if (!outcome.ok) process.exitCode ||= 1;
        }),
      ),
  });
};
