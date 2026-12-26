import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { REPORT_MAX_MISMATCHES } from "../domain/invention/inventionDiff.js";
import {
  FUZZ_MAX_SEEDS,
  formatFuzzReport,
  type FuzzFailure,
} from "../domain/invention/inventionFuzz.js";
import { REDUCE_BUDGET } from "../domain/invention/inventionReduce.js";
import { parseArgv } from "./inventionDiffCommand.js";
import {
  fuzzSeed,
  fuzzSetupSeeds,
  type FuzzSetup,
  type SeedResult,
} from "./inventionFuzzRunner.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDUCE_TESTS = 10_000;

const DESCRIPTION =
  'Seeded differential fuzzer. Usage: invention-fuzz --generator \'["node","gen.mjs"]\' --subject \'["node","dist/compile.mjs"]\' --oracle \'["node","oracle.mjs"]\' [--seeds 100] [--seed-start 1] [--reduce]. For each seed, counting up from the first one, runs the generator (JSON arrays of argv strings, no shell; {seed} in a word becomes the seed, else the seed is appended as the last argument) and takes its stdout as the input. Runs the subject and the oracle on that input as invention-diff runs a corpus file (the path of the input file appended as the last argument, or its content on stdin with --stdin) and compares exit codes and stdout (trailing whitespace at the end ignored). Saves each failing input in the save folder as seed-<n><ext>, over a file of that name; with --reduce also the smallest input found that still fails the same way, as seed-<n>.min<ext> (a seed that timed out is not reduced). Prints "N of N seeds match" and exits 0, or prints up to 5 failures and exits 1. A generator that exits non-zero, times out or prints nothing is a failing seed; a command that cannot be spawned stops the run. A run in which every seed gave the same input, or in which the oracle gave no output and a non-zero exit code for every input, fails: it proves nothing. Nothing is random and no clock is read, so the same options give the same run.';

const SAME_INPUT =
  "every seed gave the same input, so the run proves nothing; the generator must use its seed";
const SILENT_ORACLE =
  "the oracle gave no output and a non-zero exit code for every input, so the run proves nothing";

/** The seeds that have run, counted. */
interface Tally {
  /** The first failures, as many as the report prints, and the notes that came with them. */
  readonly kept: readonly FuzzFailure[];
  readonly notes: readonly string[];
  readonly ran: number;
  readonly failed: number;
  /** How many inputs the oracle took. */
  readonly live: number;
  /** The first input, and whether a later input differed from it. */
  readonly first: string | null;
  readonly varied: boolean;
}

const NO_SEED: Tally = {
  kept: [],
  notes: [],
  ran: 0,
  failed: 0,
  live: 0,
  first: null,
  varied: false,
};

/** The tally with one more seed. */
const counted = (tally: Tally, seed: SeedResult): Tally => {
  const { failure, note, input } = seed;
  const room = tally.kept.length < REPORT_MAX_MISMATCHES;
  const differs =
    input !== null && tally.first !== null && input !== tally.first;
  return {
    kept: failure !== null && room ? [...tally.kept, failure] : tally.kept,
    notes: note !== null && room ? [...tally.notes, note] : tally.notes,
    ran: tally.ran + 1,
    failed: tally.failed + (failure === null ? 0 : 1),
    live: tally.live + (seed.live ? 1 : 0),
    first: tally.first ?? input,
    varied: tally.varied || differs,
  };
};

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Why a run in which every seed matched could not have failed, or null. Each seed of such a run had an input. */
const vacuousReason = (tally: Tally): string | null => {
  if (tally.ran >= 2 && !tally.varied) return SAME_INPUT;
  return tally.live === 0 ? SILENT_ORACLE : null;
};

/** The text of a run and whether it passed. A run that stopped, or that could not have failed, does not pass. */
const verdict = (
  tally: Tally,
  stop: string | null,
): { text: string; ok: boolean } => {
  const clean = tally.failed === 0 && stop === null;
  const vacuous = clean ? vacuousReason(tally) : null;
  if (vacuous !== null) return { text: vacuous, ok: false };
  const report = formatFuzzReport(tally.kept, tally.ran, tally.failed);
  const lines = [
    ...tally.notes,
    ...(tally.ran === 0 ? [] : [report]),
    ...(stop === null ? [] : [stop]),
  ];
  return { text: lines.join("\n"), ok: clean };
};

/**
 * Run the seeds one after another, in order; the text to print and whether the run passed. The run
 * stops at the limit of failing seeds, and at the first command that cannot start or file that
 * cannot be written; the report then covers the seeds that ran and a last line says why it stopped.
 */
export const runFuzz = async (
  setup: FuzzSetup,
): Promise<{ text: string; ok: boolean }> => {
  const seeds = fuzzSetupSeeds(setup);
  if (!seeds.ok) return { text: seeds.error, ok: false };
  let tally = NO_SEED;
  let stop: string | null = null;
  for (const seed of seeds.value) {
    if (tally.failed >= setup.maxFailures) {
      const failing = plural(tally.failed, "failing seed");
      const left = plural(seeds.value.length - tally.ran, "seed");
      stop = `stopped after ${failing}; ${left} did not run`;
      break;
    }
    try {
      tally = counted(tally, await fuzzSeed(setup, seed));
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      stop = `stopped at seed ${seed}: ${cause.message}`;
      break;
    }
  }
  return verdict(tally, stop);
};

const fuzzOptions = z.object({
  generator: z
    .string()
    .min(1)
    .describe("Generator argv as a JSON array; {seed} becomes the seed"),
  subject: z.string().min(1).describe("Subject argv as a JSON array"),
  oracle: z.string().min(1).describe("Oracle argv as a JSON array"),
  // Decimal digits only, like every numeric CLI input (no 0x10 or 1e3).
  seeds: cliDecimalField(
    z.number().int().min(1).max(FUZZ_MAX_SEEDS).default(100),
  ).describe("How many seeds to run, counting up from the first one"),
  seedStart: cliDecimalField(z.number().int().min(0).default(1)).describe(
    "The first seed",
  ),
  stdin: z
    .boolean()
    .default(false)
    .describe("Give each input's content on stdin, no path argument"),
  ext: z
    .string()
    .max(64)
    .default(".txt")
    .describe("Extension of input files, such as .c"),
  saveDir: z
    .string()
    .min(1)
    .max(4096)
    .default("corpus/regressions")
    .describe("Folder where failing inputs are saved"),
  reduce: z
    .boolean()
    .default(false)
    .describe("Shrink each failing input by lines and save that one too"),
  maxReduceTests: cliDecimalField(
    z.number().int().min(1).max(MAX_REDUCE_TESTS).default(REDUCE_BUDGET),
  ).describe("With --reduce, the most runs one reduction makes"),
  timeoutMs: cliDecimalField(
    z.number().int().min(1).max(3_600_000).default(DEFAULT_TIMEOUT_MS),
  ).describe("Time limit of each run in milliseconds"),
  maxFailures: cliDecimalField(
    z.number().int().min(1).max(FUZZ_MAX_SEEDS).default(5),
  ).describe("Stop after this many failing seeds"),
  workDir: z
    .string()
    .min(1)
    .max(4096)
    .default(".ia/fuzz")
    .describe("Folder where the input of the running seed is written"),
});

/** The run the options ask for. Throws when an argv option is not a JSON array of strings. */
const fuzzSetup = (options: z.output<typeof fuzzOptions>): FuzzSetup => ({
  generator: parseArgv("generator", options.generator),
  subject: parseArgv("subject", options.subject),
  oracle: parseArgv("oracle", options.oracle),
  seedStart: options.seedStart,
  seedCount: options.seeds,
  stdin: options.stdin,
  timeoutMs: options.timeoutMs,
  extension: options.ext,
  workDir: options.workDir,
  saveDir: options.saveDir,
  reduceTests: options.reduce ? options.maxReduceTests : 0,
  maxFailures: options.maxFailures,
});

/** Register `invention-fuzz`, a CLI-only seeded differential fuzzer: a subject against an oracle on generated inputs. */
export const registerInventionFuzzCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionFuzz, {
    description: DESCRIPTION,
    options: fuzzOptions,
    run: ({ options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionFuzz, async () => {
        const outcome = await (async () => {
          try {
            return await runFuzz(fuzzSetup(options));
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
