import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import {
  normalizeTraceFile,
  sliceTraceFile,
  summarizeTraceFile,
  type TraceNormalizeOptions,
  type TraceSliceOptions,
} from "./inventionTraceFiles.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEVICE = /^[0-9a-fA-F]{4}:[0-9a-fA-F]{4}$/u;
const MAX_PATH = 4096;
const MAX_REGIONS = 16;
const MAX_MASKS = 256;
/** The most characters of a MARK text, which a --from or --to names. */
const MARK_CHARACTERS = 200;

const DESCRIPTION =
  "Recorded register-trace tools for a device driver, run by the operator and never by a builder. " +
  "Usage: invention-trace <normalize|slice|summary> --input <path> [--output <path>] [--format mmiotrace|vfio] [--device <vendor:device>] [--region <name>=0x<base>:0x<length>] [--from <text>] [--to <text>] [--first <n>] [--last <n>] [--drop <register>] [--mask <register>=0x<mask>] [--keep-repeats]. " +
  "normalize reads a recorded log and writes a trace file of one access or mark per line; it knows the mmiotrace and QEMU vfio log formats from their documentation only, and takes the device regions from the PCIDEV line of --device or from the --region values. " +
  "slice reads a trace file, cuts the window between the --from and --to markers, applies the --drop, --mask and repeat policy, and writes a slice that must stay under 4 MiB, the most a reference file may have, and belongs under refs/traces/. " +
  "summary reads a trace file and prints what a planner should read before it plans a driver. " +
  "Each action writes its text to standard output and exits 0 on success or 1 on a refusal or a run that could not read or write a file.";

const traceOptions = z.object({
  input: z
    .string()
    .min(1)
    .max(MAX_PATH)
    .describe(
      "The recorded log for normalize, or the trace file for slice and summary",
    ),
  output: z
    .string()
    .min(1)
    .max(MAX_PATH)
    .optional()
    .describe(
      "The trace file normalize writes, or the slice slice writes; normalize and slice need it",
    ),
  format: z
    .enum(["mmiotrace", "vfio"])
    .default("mmiotrace")
    .describe("The log format of the input for normalize"),
  device: z
    .string()
    .regex(DEVICE)
    .optional()
    .describe(
      "The PCI device, four hex digits, a colon, four hex digits, whose PCIDEV line gives the regions for mmiotrace",
    ),
  region: z
    .array(z.string().min(1).max(MAX_PATH))
    .max(MAX_REGIONS)
    .default([])
    .describe(
      "<name>=0x<base>:0x<length> regions for mmiotrace; repeatable, at most 16",
    ),
  from: z
    .string()
    .min(1)
    .max(MARK_CHARACTERS)
    .optional()
    .describe("The marker text that opens the slice window"),
  to: z
    .string()
    .min(1)
    .max(MARK_CHARACTERS)
    .optional()
    .describe("The marker text that closes the slice window"),
  // Decimal digits only, like every numeric CLI input (no 0x10 or 1e3).
  first: cliDecimalField(z.number().int().min(1).optional()).describe(
    "The number of the first access that may stay in the slice",
  ),
  last: cliDecimalField(z.number().int().min(1).optional()).describe(
    "The number of the last access that may stay in the slice",
  ),
  drop: z
    .array(z.string().min(1).max(MAX_PATH))
    .max(MAX_MASKS)
    .default([])
    .describe(
      "Registers named <region>+0x<offset> whose accesses are left out; repeatable, at most 256",
    ),
  mask: z
    .array(z.string().min(1).max(MAX_PATH))
    .max(MAX_MASKS)
    .default([])
    .describe(
      "<register>=0x<mask> masks the writes of a register; repeatable, at most 256",
    ),
  keepRepeats: z
    .boolean()
    .default(false)
    .describe("Keep every read, also one that repeats the read before it"),
});

/** The run one action asks for; normalize and slice need an output, summary does not. */
const runAction = async (
  action: "normalize" | "slice" | "summary",
  options: z.output<typeof traceOptions>,
): Promise<{ text: string; ok: boolean }> => {
  if (action === "summary") return summarizeTraceFile(options.input);
  if (options.output === undefined)
    return { text: `${action} needs --output`, ok: false };
  if (action === "normalize") {
    const normalize: TraceNormalizeOptions = {
      input: options.input,
      output: options.output,
      format: options.format,
      ...(options.device !== undefined && { device: options.device }),
      regions: options.region,
    };
    return normalizeTraceFile(normalize);
  }
  const slice: TraceSliceOptions = {
    input: options.input,
    output: options.output,
    ...(options.from !== undefined && { from: options.from }),
    ...(options.to !== undefined && { to: options.to }),
    ...(options.first !== undefined && { first: options.first }),
    ...(options.last !== undefined && { last: options.last }),
    drop: options.drop,
    masks: options.mask,
    keepRepeats: options.keepRepeats,
  };
  return sliceTraceFile(slice);
};

/** Register `invention-trace`, a CLI-only recorded register-trace tool: normalize, slice and summary. */
export const registerInventionTraceCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionTrace, {
    description: DESCRIPTION,
    args: z.object({
      action: z
        .enum(["normalize", "slice", "summary"])
        .describe("The action: normalize, slice or summary"),
    }),
    options: traceOptions,
    run: ({ args, options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionTrace, async () => {
        const outcome = await runAction(args.action, options);
        process.stdout.write(`${outcome.text}\n`);
        if (!outcome.ok) process.exitCode ||= 1;
      }),
  });
};
