import { z } from "zod";
import type { InventionLedger } from "./inventionLedger.js";

/** The shortest and the longest time limit, in milliseconds: one second and one hour. */
const MIN_LIMIT_MS = 1000;
const MAX_LIMIT_MS = 3_600_000;
/** The limits of a workspace whose config names none. */
const DEFAULT_TEST_TIMEOUT_MS = 300_000;
const DEFAULT_SUITE_TIMEOUT_MS = 300_000;
const DEFAULT_FACTOR = 4;
const DEFAULT_BOOT_REPEAT = 1;
const DEFAULT_RETRIES = 1;
/** The least time a test with a recorded duration gets: a run of 2 s is not cut off at 8 s. */
const RECORDED_FLOOR_MS = 20_000;
/** The most a loaded machine stretches a limit. */
const MAX_STRETCH = 4;
const HUNDREDTHS = 100;
/** The first field of `/proc/loadavg`: the load average of the last minute. */
const FIRST_LOAD = /^\s*(\d{1,9}(?:\.\d{1,9})?)(?:\s|$)/u;

const limitMs = () => z.int().min(MIN_LIMIT_MS).max(MAX_LIMIT_MS);

/** The block `test_limits` of `.ia/config.json`: how long tests may run and how often they are run. */
export const testLimitsSchema = z.strictObject({
  test_timeout_ms: limitMs()
    .exactOptional()
    .describe(
      "The most one run of a node's test command may take, in milliseconds (300000 when unset). A node with a recorded duration gets timeout_factor times that duration, at least 20 seconds and never more than this.",
    ),
  suite_timeout_ms: limitMs()
    .exactOptional()
    .describe(
      "The least limit of the whole-suite run, in milliseconds (300000 when unset). It grows to timeout_factor times the recorded durations of the passing builds.",
    ),
  timeout_factor: z
    .number()
    .min(1)
    .max(20)
    .exactOptional()
    .describe(
      "How many times its recorded duration a test may take, 1 to 20 (4 when unset).",
    ),
  boot_repeat: z
    .int()
    .min(1)
    .max(20)
    .exactOptional()
    .describe(
      "Passes in a row a kernel boot test needs before it is recorded, 1 to 20 (1 when unset). A file tests/boot_<name>.repeat sets it for one boot test.",
    ),
  retries: z
    .int()
    .min(0)
    .max(5)
    .exactOptional()
    .describe(
      "Further runs of a failing test command, 0 to 5 (1 when unset). A pass after a failure is a flaky test: nothing is recorded.",
    ),
});

/** The parsed `test_limits` block. */
export type TestLimitsConfig = z.output<typeof testLimitsSchema>;

/** The limits IA works with: the values of the config, each with its default. */
interface TestLimits {
  readonly testTimeoutMs: number;
  readonly suiteTimeoutMs: number;
  readonly factor: number;
  readonly bootRepeat: number;
  readonly retries: number;
}

/** The test limits of a workspace: the `test_limits` block of its config, with the defaults 300000, 300000, 4, 1 and 1 for what it leaves out. */
export const testLimitsOf = (
  config: TestLimitsConfig | undefined,
): TestLimits => ({
  testTimeoutMs: config?.test_timeout_ms ?? DEFAULT_TEST_TIMEOUT_MS,
  suiteTimeoutMs: config?.suite_timeout_ms ?? DEFAULT_SUITE_TIMEOUT_MS,
  factor: config?.timeout_factor ?? DEFAULT_FACTOR,
  bootRepeat: config?.boot_repeat ?? DEFAULT_BOOT_REPEAT,
  retries: config?.retries ?? DEFAULT_RETRIES,
});

/** The load average of the last minute in the text of `/proc/loadavg`, its first field; undefined when the text does not start with a number. */
export const parseLoadAverage = (text: string): number | undefined => {
  const first = FIRST_LOAD.exec(text)?.[1];
  return first === undefined ? undefined : Number(first);
};

/**
 * How much longer a test may take on this machine now: 1 when the load is unknown or at most the
 * CPU count, else the load per CPU rounded to two decimals, at most 4. A machine that runs two
 * busy processes per CPU gives each about half the time, so a limit is doubled.
 */
export const loadStretch = (load: number | undefined, cpus: number): number => {
  if (load === undefined || !Number.isFinite(load)) return 1;
  if (!(cpus > 0) || load <= cpus) return 1;
  const perCpu = Math.round((load / cpus) * HUNDREDTHS) / HUNDREDTHS;
  return Math.min(MAX_STRETCH, perCpu);
};

/** A stretch of at least 1; anything else, a value that is no number included, counts as 1. */
const stretchOf = (stretch: number): number => (stretch >= 1 ? stretch : 1);

/** Whole milliseconds, at most one hour. */
const capped = (ms: number): number =>
  Math.min(MAX_LIMIT_MS, Math.max(1, Math.ceil(ms)));

/**
 * The time limit of one run of a test command, in whole milliseconds. Without a recorded duration
 * it is `baseMs` times the stretch. With one it is `recordedMs` times `factor`, at least 20
 * seconds, times the stretch: a test that took 2 s and then hangs is stopped after 20 s, not after
 * the base of 300 s. A recorded duration never raises the limit above `baseMs` times the stretch,
 * and no limit is above one hour.
 */
export const timeLimitFor = (input: {
  readonly recordedMs?: number;
  readonly baseMs: number;
  readonly factor: number;
  readonly stretch: number;
}): number => {
  const stretch = stretchOf(input.stretch);
  const ceiling = input.baseMs * stretch;
  if (input.recordedMs === undefined) return capped(ceiling);
  const own = Math.max(RECORDED_FLOOR_MS, input.recordedMs * input.factor);
  return capped(Math.min(ceiling, own * stretch));
};

/**
 * The time limit of the whole-suite run, in whole milliseconds: `suiteTimeoutMs`, or `factor`
 * times the sum of the recorded durations of the passing builds when that is more (the suite runs
 * what those builds ran), times the stretch, at most one hour.
 */
export const suiteLimitFor = (
  ledger: InventionLedger,
  limits: { readonly suiteTimeoutMs: number; readonly factor: number },
  stretch: number,
): number => {
  const recorded = Object.values(ledger.nodes).reduce(
    (sum, { build }) => sum + (build?.passed === true ? build.duration_ms : 0),
    0,
  );
  const own = Math.max(limits.suiteTimeoutMs, limits.factor * recorded);
  return capped(own * stretchOf(stretch));
};
