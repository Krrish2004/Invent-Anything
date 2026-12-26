import { err, ok, type Result } from "../result.js";
import {
  REPORT_MAX_MISMATCHES,
  compareRuns,
  formatDiffReport,
  type DiffRun,
} from "./inventionDiff.js";

/** Pure parts of `invention-fuzz`: the seeds, the generator argv, the outcome of a seed, the names of saved inputs and the report. */

/** The most seeds one run takes; a longer campaign is several runs with other start seeds. */
export const FUZZ_MAX_SEEDS = 100_000;
/** The text the seed replaces in a generator argument. */
export const FUZZ_SEED_TOKEN = "{seed}";

const EXTENSION = /^(?:\.[A-Za-z0-9_+-]{1,16}){0,3}$/u;

/** A seed whose generator gave no input. */
export interface FuzzGeneratorFailure {
  readonly kind: "generator";
  readonly seed: number;
  readonly reason: string;
}

/** A seed whose subject and oracle disagreed, or ran out of time. */
export interface FuzzMismatch {
  /** `output`: stdout differs. `exit`: the exit codes differ. `both`: both differ. `timeout`: the subject or the oracle timed out. */
  readonly kind: "output" | "exit" | "both" | "timeout";
  readonly seed: number;
  readonly reason: string;
  readonly subject: DiffRun;
  readonly oracle: DiffRun;
}

/** What one seed came to. */
export type FuzzOutcome =
  | { readonly kind: "match"; readonly seed: number }
  | FuzzGeneratorFailure
  | FuzzMismatch;

/** A seed that did not match, with the paths of the files saved for it. */
export interface FuzzFailure {
  readonly outcome: FuzzGeneratorFailure | FuzzMismatch;
  /** Where the generated input was saved, when it was. */
  readonly input?: string;
  /** Where the reduced input was saved, when a smaller failing input was found. */
  readonly reduced?: string;
}

/** The seeds of a run: `count` whole numbers counting up from `start`. Nothing is random and no clock is read. */
export const fuzzSeeds = (
  start: number,
  count: number,
): Result<number[], string> => {
  if (!Number.isSafeInteger(start) || start < 0)
    return err(`the start seed ${start} is not a whole number from 0 up`);
  if (!Number.isInteger(count) || count < 1 || count > FUZZ_MAX_SEEDS)
    return err(
      `the seed count ${count} is not a whole number from 1 to ${FUZZ_MAX_SEEDS}`,
    );
  // Exact in whole numbers; the sum start + count - 1 would be rounded first.
  if (start > Number.MAX_SAFE_INTEGER - (count - 1))
    return err(`the last seed is past ${Number.MAX_SAFE_INTEGER}`);
  return ok(Array.from({ length: count }, (_, index) => start + index));
};

/**
 * The generator argv for a seed: `{seed}` is replaced, every time it occurs, in each word that has
 * it (the program name included); when no word has it, the seed is appended as the last argument.
 */
export const seededArgv = (
  generator: readonly string[],
  seed: number,
): string[] => {
  const text = String(seed);
  return generator.some((word) => word.includes(FUZZ_SEED_TOKEN))
    ? generator.map((word) => word.replaceAll(FUZZ_SEED_TOKEN, text))
    : [...generator, text];
};

const generatorFailure = (run: DiffRun): string | null => {
  if (run.timedOut) return "timed out";
  if (run.code !== 0) return `exit ${run.code ?? "none"}`;
  return run.stdout.trim() === "" ? "no output" : null;
};

/**
 * The outcome of a seed whose generator gave no input, or null when it gave one. The input is the
 * generator's stdout. A timeout, an exit code other than 0 and an output of nothing but whitespace
 * are failures: an empty input would make every seed match without testing anything.
 */
export const generatorOutcome = (
  seed: number,
  run: DiffRun,
): FuzzGeneratorFailure | null => {
  const reason = generatorFailure(run);
  return reason === null ? null : { kind: "generator", seed, reason };
};

/**
 * What a seed came to, from the subject run and the oracle run on its input. The rules are those
 * of `compareRuns`: a timeout first, then the exit codes, then stdout up to trailing whitespace.
 */
export const fuzzOutcome = (
  seed: number,
  subject: DiffRun,
  oracle: DiffRun,
): FuzzOutcome => {
  const reason = compareRuns(subject, oracle);
  if (reason === null) return { kind: "match", seed };
  const runs = { seed, subject, oracle };
  if (subject.timedOut || oracle.timedOut)
    return { ...runs, kind: "timeout", reason };
  // With the exit codes made equal, compareRuns speaks about stdout alone.
  const output = compareRuns({ ...subject, code: oracle.code }, oracle);
  if (output === null) return { ...runs, kind: "exit", reason };
  return subject.code === oracle.code
    ? { ...runs, kind: "output", reason }
    : { ...runs, kind: "both", reason: `${reason}; ${output}` };
};

const classOf = (outcome: FuzzOutcome): string =>
  outcome.kind === "both" ? "exit" : outcome.kind;

const oracleCode = (outcome: FuzzOutcome): number | null | undefined =>
  "oracle" in outcome ? outcome.oracle.code : undefined;

/**
 * Whether a reduction candidate still fails the way the original seed did, so that delta debugging
 * does not slide into another failure: the exit codes differ in both (`exit` or `both`), or only
 * stdout differs in both, or both timed out. Unless the original timed out, the oracle's exit code
 * is also the same in both, so a candidate the oracle rejects (an input cut into something that is
 * no longer valid) is not the same failure. A seed that matched has no failure to keep.
 */
export const sameFuzzFailure = (
  original: FuzzOutcome,
  candidate: FuzzOutcome,
): boolean =>
  original.kind !== "match" &&
  classOf(candidate) === classOf(original) &&
  (original.kind === "timeout" ||
    oracleCode(candidate) === oracleCode(original));

/** A checked extension for saved inputs: empty, or up to three dot-led parts such as `.c` or `.tar.gz`; never a path. */
export const fuzzExtension = (text: string): Result<string, string> => {
  if (EXTENSION.test(text)) return ok(text);
  const shown = JSON.stringify(text);
  return err(`the extension ${shown} must be empty or like .c or .tar.gz`);
};

/** The file name of a seed's saved input, `seed-<n><ext>`. */
export const fuzzInputName = (seed: number, extension: string): string =>
  `seed-${seed}${extension}`;

/** The file name of a seed's reduced input, `seed-<n>.min<ext>`. */
export const fuzzReducedName = (seed: number, extension: string): string =>
  `seed-${seed}.min${extension}`;

/** The differential runner's lines for one mismatch, the seed standing where the corpus file does. */
const mismatchLines = (mismatch: FuzzMismatch): string => {
  const { reason, subject, oracle } = mismatch;
  const file = `seed ${mismatch.seed}`;
  const text = formatDiffReport([{ file, reason, subject, oracle }], 1);
  // The last line is the differential runner's own tally, `0 of 1 cases match`.
  return text.slice(0, text.lastIndexOf("\n"));
};

const describeFailure = (failure: FuzzFailure): string => {
  const { outcome, input, reduced } = failure;
  return [
    outcome.kind === "generator"
      ? `GENERATOR FAILED seed ${outcome.seed}: ${outcome.reason}`
      : mismatchLines(outcome),
    ...(input === undefined ? [] : [`  input: ${input}`]),
    ...(reduced === undefined ? [] : [`  reduced input: ${reduced}`]),
  ].join("\n");
};

/**
 * The text `invention-fuzz` prints: `N of N seeds match` alone when no seed failed, else the first
 * five failures (both outputs cut as the differential runner cuts them) and then `M of N seeds
 * match`. `failed` is the number of all failing seeds when the caller kept only the first ones.
 */
export const formatFuzzReport = (
  failures: readonly FuzzFailure[],
  total: number,
  failed = failures.length,
): string =>
  [
    ...failures.slice(0, REPORT_MAX_MISMATCHES).map(describeFailure),
    `${total - failed} of ${total} seeds match`,
  ].join("\n");
