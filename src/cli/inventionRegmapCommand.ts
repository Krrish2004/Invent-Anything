import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { draft, generate } from "./inventionRegmapCommandFlow.js";
import type { CliInstance } from "./types.js";

const MAX_PATH_CHARACTERS = 4096;
const MAX_NAMES = 64;

/** The options of one run: exactly one of `map` and `draftFrom`, and where the result goes. */
export interface RegmapOptions {
  readonly map?: string | undefined;
  readonly output?: string | undefined;
  readonly check: boolean;
  readonly draftFrom?: string | undefined;
  readonly device?: string | undefined;
  readonly prefix?: string | undefined;
  readonly strip?: string | undefined;
  readonly name: readonly string[];
}

const giveOne = (): { text: string; ok: boolean } => ({
  text: "give --map or --draft-from, one of them",
  ok: false,
});

/**
 * Run one job of the command: generate the header of the map and write it, or with `check` only
 * compare it with the one on disk, or draft a map from the C header. Exactly one of `map` and
 * `draftFrom` must be given; `check` is a job of the map, so it is refused with a draft, which is
 * written and never checked. A file that cannot be read or written is a `regmap failed:` line,
 * never a rejection.
 */
export const runRegmap = async (
  options: RegmapOptions,
): Promise<{ text: string; ok: boolean }> => {
  const { map, draftFrom } = options;
  if (map !== undefined) {
    if (draftFrom !== undefined) return giveOne();
    return generate(options, map);
  }
  if (draftFrom === undefined) return giveOne();
  if (options.check)
    return {
      text: "--check compares a map with its header; a draft is written, not checked",
      ok: false,
    };
  return draft(options, draftFrom);
};

const pathOption = () => z.string().min(1).max(MAX_PATH_CHARACTERS);

const regmapOptions = z.object({
  map: pathOption()
    .optional()
    .describe(
      "The register map to generate the C header of, refs/<device>.regs",
    ),
  output: pathOption()
    .optional()
    .describe(
      "Where the generated header goes (default: the gen folder beside the map, <device>_regs.h)",
    ),
  check: z
    .boolean()
    .default(false)
    .describe(
      "Check that the header on disk is the one the map gives, and write nothing",
    ),
  draftFrom: pathOption()
    .optional()
    .describe(
      "Draft a register map from this C header instead of generating from a map",
    ),
  device: z
    .string()
    .min(1)
    .max(32)
    .optional()
    .describe("The device name of the draft, a lower-case C name"),
  prefix: z
    .string()
    .min(1)
    .max(32)
    .optional()
    .describe("The prefix record of the draft, an upper-case C name"),
  strip: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(
      "Cut this start from the constant names of the draft, for example VIRTIO_GPU_",
    ),
  name: z
    .array(z.string().min(1).max(64))
    .max(MAX_NAMES)
    .default([])
    .describe(
      "A start of the constant names to keep, for example VIRTIO_GPU_CMD_; repeatable, empty keeps every constant",
    ),
});

const DESCRIPTION =
  "Register map tool for device drivers. A register map is one line-based file, refs/<device>.regs, holding every register offset, value and layout of a device, each line citing its source. Two jobs: with --map, write the C header of the map, by default under <folder of the map>/gen/<device>_regs.h, which a leaf includes by a relative path, for example ../refs/gen/vgpu_regs.h from a file one level below the workspace root, and use its names instead of typing values, or with --check verify that the header on disk is the one the map gives and write nothing; with --draft-from, draft a register map from a C header, so that its constants are typed never again. Exits 0 when the header matches the map or was written, and 1 when the map is refused, the header is stale, or a file cannot be read or written.";

/** Register `invention-regmap`, a CLI-only register map tool: the C header of a map, and a draft of a map from a C header. */
export const registerInventionRegmapCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionRegmap, {
    description: DESCRIPTION,
    options: regmapOptions,
    run: ({ options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionRegmap, async () => {
        const outcome = await runRegmap({
          map: options.map,
          output: options.output,
          check: options.check,
          draftFrom: options.draftFrom,
          device: options.device,
          prefix: options.prefix,
          strip: options.strip,
          name: options.name,
        });
        process.stdout.write(`${outcome.text}\n`);
        if (!outcome.ok) process.exitCode ||= 1;
      }),
  });
};
