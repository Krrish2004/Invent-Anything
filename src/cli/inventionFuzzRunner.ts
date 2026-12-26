import { mkdir, rm, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import { join, resolve } from "node:path";

import type { DiffRun } from "../domain/invention/inventionDiff.js";
import {
  fuzzExtension,
  fuzzInputName,
  fuzzOutcome,
  fuzzReducedName,
  fuzzSeeds,
  generatorOutcome,
  sameFuzzFailure,
  seededArgv,
  type FuzzFailure,
  type FuzzMismatch,
} from "../domain/invention/inventionFuzz.js";
import {
  linesWithEndings,
  reduceLines,
  type Reduction,
  type StillFails,
} from "../domain/invention/inventionReduce.js";
import { err, type Result } from "../domain/result.js";
import { DiffSpawnError, runDiffCommand } from "./inventionDiffRunner.js";

/** One seed of `invention-fuzz`: the generator makes an input, the subject and the oracle run on it, and a failing input is saved and reduced. */

/** What a run of `invention-fuzz` needs; the command fills it from its options. */
export interface FuzzSetup {
  readonly generator: readonly string[];
  readonly subject: readonly string[];
  readonly oracle: readonly string[];
  readonly seedStart: number;
  readonly seedCount: number;
  /** Give each input's content on stdin instead of its path as the last argument. */
  readonly stdin: boolean;
  /** The time limit of each run of the generator, the subject and the oracle, in milliseconds. */
  readonly timeoutMs: number;
  /** The extension of input files, such as `.c`. */
  readonly extension: string;
  /** Where the input of the running seed is written; the file is deleted when the seed ends. */
  readonly workDir: string;
  /** Where failing inputs are kept. */
  readonly saveDir: string;
  /** The most runs of the subject and the oracle that one reduction makes; 0 turns reduction off. */
  readonly reduceTests: number;
  /** The run stops after this many failing seeds. */
  readonly maxFailures: number;
}

/** What one seed came to. */
export interface SeedResult {
  /** The failure to report; null when the seed matched. */
  readonly failure: FuzzFailure | null;
  /** A line to print above the report; null when there is none. */
  readonly note: string | null;
  /** The generated input; null when the generator gave none. */
  readonly input: string | null;
  /** Whether the oracle took the input: it exited with code 0, or it printed something. */
  readonly live: boolean;
}

const NOT_REPEATED =
  "did not fail the same way on a second run, so it was not reduced";
const TIMED_OUT = "timed out, so it was not reduced";

const sameWords = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  left.every((word, index) => word === right[index]);

/**
 * The seeds a setup runs, or why it cannot run: an extension that is not one, a subject that is
 * the oracle (the two cannot disagree), one folder for both uses (a saved input would be deleted
 * with the work file of its seed), or seed numbers out of range.
 */
export const fuzzSetupSeeds = (setup: FuzzSetup): Result<number[], string> => {
  const extension = fuzzExtension(setup.extension);
  if (!extension.ok) return extension;
  if (sameWords(setup.subject, setup.oracle))
    return err("--subject and --oracle are the same command");
  if (resolve(setup.workDir) === resolve(setup.saveDir))
    return err("--work-dir and --save-dir are the same folder");
  return fuzzSeeds(setup.seedStart, setup.seedCount);
};

type Pair = readonly [subject: DiffRun, oracle: DiffRun];

/**
 * The subject and the oracle on one input file at the same time, as `invention-diff` runs a corpus
 * file. Both runs have ended when this settles, so a command that cannot start leaves no child of
 * the other one behind, and the caller may delete the file.
 */
const runPair = async (setup: FuzzSetup, file: string): Promise<Pair> => {
  const base = { file, stdin: setup.stdin, timeoutMs: setup.timeoutMs };
  const [subject, oracle] = await Promise.allSettled([
    runDiffCommand({ ...base, argv: setup.subject, role: "subject" }),
    runDiffCommand({ ...base, argv: setup.oracle, role: "oracle" }),
  ]);
  if (subject.status === "rejected") throw subject.reason;
  if (oracle.status === "rejected") throw oracle.reason;
  return [subject.value, oracle.value];
};

/**
 * The generator's run for a seed; its stdout is the input. The generator gets an empty stdin and
 * no path argument. `runDiffCommand` knows two roles, so the generator borrows one, and the error
 * of a generator that cannot start is reworded.
 */
const generate = async (setup: FuzzSetup, seed: number): Promise<DiffRun> => {
  try {
    return await runDiffCommand({
      argv: seededArgv(setup.generator, seed),
      role: "subject",
      file: devNull,
      stdin: true,
      timeoutMs: setup.timeoutMs,
    });
  } catch (cause) {
    if (!(cause instanceof DiffSpawnError)) throw cause;
    const message = cause.message.replace("the subject", "the generator");
    throw new DiffSpawnError(message);
  }
};

/**
 * Shrink a failing input by lines (`reduceLines`). A candidate is written over the seed's work
 * file and still fails when it fails the way the seed did (`sameFuzzFailure`); a candidate whose
 * subject or oracle cannot start does not. Null when nothing is tried: reduction is off, or the
 * seed timed out, where every candidate that still hangs would cost the whole time limit.
 */
const shrink = async (
  setup: FuzzSetup,
  mismatch: FuzzMismatch,
  lines: readonly string[],
  file: string,
): Promise<Reduction | null> => {
  if (setup.reduceTests < 1 || mismatch.kind === "timeout") return null;
  const stillFails: StillFails = async (tried) => {
    await writeFile(file, tried.join(""));
    try {
      const [subject, oracle] = await runPair(setup, file);
      const outcome = fuzzOutcome(mismatch.seed, subject, oracle);
      return sameFuzzFailure(mismatch, outcome);
    } catch (cause) {
      if (cause instanceof DiffSpawnError) return false;
      throw cause;
    }
  };
  return reduceLines(lines, stillFails, setup.reduceTests);
};

/**
 * Save a failing input in the save folder and, when the reduction found a smaller input that still
 * fails, that one beside it. The reduction first runs the input once more; a failure that does not
 * repeat there is not reduced, and a note says so. A note also says so when reduction was asked
 * for and the seed timed out, which is never reduced.
 */
const record = async (
  setup: FuzzSetup,
  mismatch: FuzzMismatch,
  text: string,
  file: string,
): Promise<Pick<SeedResult, "failure" | "note">> => {
  const { seed } = mismatch;
  await mkdir(setup.saveDir, { recursive: true });
  const input = join(setup.saveDir, fuzzInputName(seed, setup.extension));
  await writeFile(input, text);
  const lines = linesWithEndings(text);
  const reduction = await shrink(setup, mismatch, lines, file);
  if (reduction === null || reduction.lines.length >= lines.length) {
    const skipped = setup.reduceTests >= 1 && mismatch.kind === "timeout";
    const reason =
      reduction?.end === "passes" ? NOT_REPEATED : skipped ? TIMED_OUT : null;
    const note = reason === null ? null : `seed ${seed} ${reason}`;
    return { failure: { outcome: mismatch, input }, note };
  }
  const reduced = join(setup.saveDir, fuzzReducedName(seed, setup.extension));
  await writeFile(reduced, reduction.lines.join(""));
  return { failure: { outcome: mismatch, input, reduced }, note: null };
};

/**
 * Run one seed of a setup that `fuzzSetupSeeds` accepted: the generator, then the subject and the
 * oracle on its output. The input is written to the work folder and deleted when the seed ends. A
 * failing input is saved in the save folder and, with reduction on, reduced. A generator that
 * gives no input is the failure of its seed. Rejects when a command cannot start or a file cannot
 * be written.
 */
export const fuzzSeed = async (
  setup: FuzzSetup,
  seed: number,
): Promise<SeedResult> => {
  const made = await generate(setup, seed);
  const refused = generatorOutcome(seed, made);
  if (refused !== null)
    return {
      failure: { outcome: refused },
      note: null,
      input: null,
      live: false,
    };
  const input = made.stdout;
  const file = join(setup.workDir, fuzzInputName(seed, setup.extension));
  await mkdir(setup.workDir, { recursive: true });
  try {
    await writeFile(file, input);
    const [subject, oracle] = await runPair(setup, file);
    const live = oracle.code === 0 || oracle.stdout.trim() !== "";
    const seen = { note: null, input, live };
    const outcome = fuzzOutcome(seed, subject, oracle);
    if (outcome.kind === "match") return { ...seen, failure: null };
    // fuzzOutcome gives no generator failure; this only narrows the type.
    if (outcome.kind === "generator") return { ...seen, failure: { outcome } };
    return { ...seen, ...(await record(setup, outcome, input, file)) };
  } finally {
    await rm(file, { force: true });
  }
};
