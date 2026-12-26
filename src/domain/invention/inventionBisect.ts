import { err, ok, type Result } from "../result.js";
import type { DiffRun } from "./inventionDiff.js";

/** Pure parts of `invention-bisect`: the search between a good and a bad point, the argv tokens, the verdict of a run and the items of a point. The report lines are in `./inventionBisectReport.js`. */

/** What a run says about a point: the test passed there, it failed there, or the point cannot be tested. */
export type BisectVerdict = "good" | "bad" | "skip";

/** Runs the test at a point. A rejection ends the search and is passed on. */
export type BisectProbe = (point: number) => Promise<BisectVerdict>;

/** Probes a search makes at most when no limit is given; the widest range of whole numbers needs 55 without a skipped point. */
export const BISECT_MAX_RUNS = 64;
/** The most items one items file names. */
export const BISECT_MAX_ITEMS = 1_000_000;
/** The text the point replaces in a word of a command. */
export const BISECT_POINT_TOKEN = "{n}";
/** The text the item of the point replaces in a word of a command. */
export const BISECT_ITEM_TOKEN = "{item}";

/** One probe: the point that was tested and what the test said there. */
export interface BisectRun {
  readonly point: number;
  readonly verdict: BisectVerdict;
}

/** What a search came to. `runs` holds every probe, in the order it was made. */
export interface Bisection {
  /**
   * Why the search ended. `found`: `bad` is `good + 1`, the first bad point. `between`: every point
   * between `good` and `bad` was skipped. `good_end_fails`, `bad_end_passes`, `end_untestable`: an
   * end did not hold and nothing was searched. `budget`: the runs ran out first.
   */
  readonly end:
    | "found"
    | "between"
    | "good_end_fails"
    | "bad_end_passes"
    | "end_untestable"
    | "budget";
  /** The highest point known good; the good end as given when the ends did not hold. */
  readonly good: number;
  /** The lowest point known bad; the bad end as given when the ends did not hold. */
  readonly bad: number;
  readonly runs: readonly BisectRun[];
}

const wholeFromZero = (value: number): boolean =>
  Number.isSafeInteger(value) && value >= 0;

/** Why a search cannot start, or null when it can. */
const whyRefused = (
  good: number,
  bad: number,
  maxRuns: number,
): string | null => {
  if (!wholeFromZero(good))
    return `the good end ${good} is not a whole number from 0 up`;
  if (!wholeFromZero(bad))
    return `the bad end ${bad} is not a whole number from 0 up`;
  if (good >= bad)
    return `the good end ${good} must be below the bad end ${bad}`;
  if (!Number.isInteger(maxRuns) || maxRuns < 2)
    return `the run limit ${maxRuns} is not a whole number from 2 up`;
  return null;
};

/**
 * The point to probe next: the middle of the open range, else the nearest point to it that was not
 * skipped, above it before below it; null when every point between the ends was skipped. The walk
 * ends after at most one step more than there are skipped points, however wide the range is.
 */
const candidate = (
  good: number,
  bad: number,
  skipped: ReadonlySet<number>,
): number | null => {
  // Never (good + bad) / 2: that sum can leave the range of exact whole numbers.
  const middle = good + Math.floor((bad - good) / 2);
  for (let step = 0; ; step += 1) {
    const above = middle + step;
    const below = middle - step;
    if (above >= bad && below <= good) return null;
    if (above < bad && !skipped.has(above)) return above;
    if (below > good && !skipped.has(below)) return below;
  }
};

/**
 * Binary search for the first bad point between a good and a bad one. A point is a whole number
 * that means "the first n things are applied". Deterministic: one probe at a time, in a fixed
 * order, with no randomness and no clock. The good end is probed first, then the bad end; an end
 * that does not hold ends the search. Then the middle of the open range is probed until `bad` is
 * `good + 1`; a skipped point is not asked again, and the nearest point to the middle that was not
 * skipped is tried in its place. Without skips that is at most 2 + ceil(log2(bad - good)) probes.
 * When a probe is due after `maxRuns` probes, the search ends with the range it has.
 * The search assumes that the verdict changes from good to bad once between the ends. With a flaky
 * test, or a fault that comes and goes, the answer is one point where a good and a bad run meet,
 * not the only one.
 * An error, with nothing probed: an end that is not a whole number from 0 up, a good end that is
 * not below the bad end, or a run limit that is not a whole number from 2 up (both ends are always
 * probed).
 */
export const bisect = async (
  good: number,
  bad: number,
  probe: BisectProbe,
  maxRuns = BISECT_MAX_RUNS,
): Promise<Result<Bisection, string>> => {
  const refused = whyRefused(good, bad, maxRuns);
  if (refused !== null) return err(refused);
  const runs: BisectRun[] = [];
  let low = good;
  let high = bad;
  const ask = async (point: number): Promise<BisectVerdict> => {
    const verdict = await probe(point);
    runs.push({ point, verdict });
    return verdict;
  };
  const ended = (end: Bisection["end"]): Result<Bisection, string> =>
    ok({ end, good: low, bad: high, runs });
  const atGood = await ask(good);
  if (atGood !== "good")
    return ended(atGood === "bad" ? "good_end_fails" : "end_untestable");
  const atBad = await ask(bad);
  if (atBad !== "bad")
    return ended(atBad === "good" ? "bad_end_passes" : "end_untestable");
  const skipped = new Set<number>();
  while (high - low > 1) {
    const point = candidate(low, high, skipped);
    // With no point left, no probe is due: every point between the ends was skipped. The limit is
    // checked after this, so running out of points is never reported as running out of runs.
    if (point === null) return ended("between");
    if (runs.length >= maxRuns) return ended("budget");
    const verdict = await ask(point);
    if (verdict === "good") low = point;
    else if (verdict === "bad") high = point;
    else skipped.add(point);
  }
  return ended("found");
};

/** True when some word of a command holds `{n}` or `{item}`; a command without one is the same at every point. */
export const usesBisectPoint = (argv: readonly string[]): boolean =>
  argv.some(
    (word) =>
      word.includes(BISECT_POINT_TOKEN) || word.includes(BISECT_ITEM_TOKEN),
  );

/**
 * The command for one point: in every word (the program name included) every `{n}` becomes the
 * point in decimal and every `{item}` becomes the item text. Nothing is appended, unlike the seed
 * of `invention-fuzz`. The item text is put in as it is: a `$` in it has no special meaning, and a
 * token inside it is not read again.
 */
export const bisectArgv = (
  argv: readonly string[],
  point: number,
  item: string,
): string[] =>
  argv.map((word) =>
    word
      .replaceAll(BISECT_POINT_TOKEN, String(point))
      .replaceAll(BISECT_ITEM_TOKEN, () => item),
  );

/**
 * What a run of the test says about its point. A run that timed out is bad whatever its code; else
 * exit code 0 is good, the exit code `skipStatus` means the point cannot be tested, and everything
 * else is bad (another code, or a run ended by a signal, whose code is null).
 */
export const bisectVerdict = (
  run: Pick<DiffRun, "code" | "timedOut">,
  skipStatus: number,
): BisectVerdict => {
  if (run.timedOut) return "bad";
  if (run.code === 0) return "good";
  return run.code === skipStatus ? "skip" : "bad";
};

/**
 * The items of an items file, in order: one per line, trimmed (CRLF is fine); blank lines and lines
 * that start with `#` are passed over. Point n then means that the first n items are applied.
 */
export const parseBisectItems = (text: string): Result<string[], string> => {
  const items = text
    .split(/[\r\n]+/u)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  if (items.length === 0) return err("the items file names no item");
  if (items.length > BISECT_MAX_ITEMS)
    return err(
      `the items file names ${items.length} items; the most is ${BISECT_MAX_ITEMS}`,
    );
  return ok(items);
};

/** The item a point names, the last of the first `point` items; empty for point 0, without items and past their end. */
export const bisectItem = (
  items: readonly string[] | null,
  point: number,
): string => items?.[point - 1] ?? "";
