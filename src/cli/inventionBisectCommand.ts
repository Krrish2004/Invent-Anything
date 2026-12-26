import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { BISECT_MAX_RUNS } from "../domain/invention/inventionBisect.js";
import { runBisect, type BisectSetup } from "./inventionBisectRunner.js";
import { parseArgv } from "./inventionDiffCommand.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_SKIP_STATUS = 125;

const DESCRIPTION =
  'Binary search for the first bad point between a good and a bad end. Usage: invention-bisect --test \'["sh","bin/run.sh","{n}"]\' --good 0 --bad 400 [--items units.txt] [--describe \'["node","describe.mjs","{n}"]\'] [--skip-status 125] [--timeout-ms 60000] [--max-runs 64], or the differential form invention-bisect --subject \'["bin/run","--pass-limit={n}"]\' --oracle \'["bin/ref"]\' --file corpus/x.c [--stdin] [--good 0] [--bad 400]. A point is a whole number that means the first n things are applied: a pass limit, the first n files of a build, or an entry of a list of stages or commits. The command that varies must hold {n}, which becomes the point in decimal, or {item}, which becomes the item the point names, the last of the first n items of the items file; a command without one of them is the same at every point. With --test the search runs that command (a JSON array of argv strings, no shell) at each point; an exit code of 0 is good, the skip status (--skip-status, default 125) means the point cannot be tested, and anything else, a time limit included, is bad. Without --test, with --subject, --oracle and --file, the search runs the subject at each point on the file and calls the point good when its run matches the one oracle run on the same file (exit codes and stdout, trailing whitespace at the end ignored), else bad; that mode has no skip. With --items, point n means the first n items of the file are applied, and the bad end defaults to their number; without --items a bad end is required. The search checks both ends first and then halves the range, in about log2 runs. It prints one line per run, then the --describe command once at the found point, each line of its stdout with "describe: " before it, and last one line that says what the search came to. The exit code is 0 only when the first bad point was found; a search that ends without one, because an end does not hold, every point between was skipped, or the run limit is reached, exits 1.';

const bisectOptions = z.object({
  test: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Test command argv as a JSON array; {n} becomes the point and {item} the item of the point",
    ),
  subject: z
    .string()
    .min(1)
    .optional()
    .describe("Subject argv as a JSON array; the differential mode"),
  oracle: z
    .string()
    .min(1)
    .optional()
    .describe("Oracle argv as a JSON array, run once on the file"),
  describe: z
    .string()
    .min(1)
    .optional()
    .describe("Command argv as a JSON array, printed once at the found point"),
  file: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "The file the subject and the oracle run on, relative to the current directory",
    ),
  stdin: z
    .boolean()
    .default(false)
    .describe("Give the file's content on stdin, no path argument"),
  items: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "Items file, one item per line; point n means the first n items are applied",
    ),
  // Decimal digits only, like every numeric CLI input (no 0x10 or 1e3).
  good: cliDecimalField(z.number().int().min(0).default(0)).describe(
    "The good end, a whole number from 0",
  ),
  bad: cliDecimalField(z.number().int().min(1).optional()).describe(
    "The bad end, a whole number from 1; the number of items when left out",
  ),
  timeoutMs: cliDecimalField(
    z.number().int().min(1).max(3_600_000).default(DEFAULT_TIMEOUT_MS),
  ).describe("Time limit of each run in milliseconds"),
  skipStatus: cliDecimalField(
    z.number().int().min(1).max(255).default(DEFAULT_SKIP_STATUS),
  ).describe("The exit code that means a point cannot be tested"),
  maxRuns: cliDecimalField(
    z.number().int().min(2).max(1000).default(BISECT_MAX_RUNS),
  ).describe("The most probes the search makes"),
});

/** The run the options ask for. Throws when an argv option is not a JSON array of strings. */
const bisectSetup = (options: z.output<typeof bisectOptions>): BisectSetup => ({
  test: options.test === undefined ? null : parseArgv("test", options.test),
  subject:
    options.subject === undefined
      ? null
      : parseArgv("subject", options.subject),
  oracle:
    options.oracle === undefined ? null : parseArgv("oracle", options.oracle),
  describe:
    options.describe === undefined
      ? null
      : parseArgv("describe", options.describe),
  file: options.file ?? null,
  stdin: options.stdin,
  good: options.good,
  bad: options.bad ?? null,
  itemsFile: options.items ?? null,
  timeoutMs: options.timeoutMs,
  skipStatus: options.skipStatus,
  maxRuns: options.maxRuns,
});

/** Register `invention-bisect`, a CLI-only binary search for the first bad point between a good and a bad end. */
export const registerInventionBisectCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionBisect, {
    description: DESCRIPTION,
    options: bisectOptions,
    run: ({ options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionBisect, async () => {
        const outcome = await (async () => {
          try {
            return await runBisect(bisectSetup(options));
          } catch (error) {
            if (error instanceof Error)
              return { text: error.message, ok: false };
            throw error;
          }
        })();
        process.stdout.write(`${outcome.text}\n`);
        if (!outcome.ok) process.exitCode ||= 1;
      }),
  });
};
