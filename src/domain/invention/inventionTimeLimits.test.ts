import { describe, expect, it } from "vitest";
import type { InventionBuildOutcome } from "./inventionBuild.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import {
  loadStretch,
  parseLoadAverage,
  suiteLimitFor,
  testLimitsOf,
  testLimitsSchema,
  timeLimitFor,
} from "./inventionTimeLimits.js";
import { startInvention } from "./inventionUnderstanding.js";

const DEFAULTS = {
  testTimeoutMs: 300_000,
  suiteTimeoutMs: 300_000,
  factor: 4,
  bootRepeat: 1,
  retries: 1,
};
const HOUR_MS = 3_600_000;
const accepts = (config: unknown): boolean =>
  testLimitsSchema.safeParse(config).success;

describe("testLimitsSchema", () => {
  it("accepts an empty block and gives the defaults for it", () => {
    expect(testLimitsSchema.parse({})).toEqual({});
    expect(testLimitsOf({})).toEqual(DEFAULTS);
    expect(testLimitsOf(undefined)).toEqual(DEFAULTS);
  });

  it("reads every field of a full block", () => {
    const config = testLimitsSchema.parse({
      test_timeout_ms: 60_000,
      suite_timeout_ms: 900_000,
      timeout_factor: 2.5,
      boot_repeat: 3,
      retries: 0,
    });
    expect(testLimitsOf(config)).toEqual({
      testTimeoutMs: 60_000,
      suiteTimeoutMs: 900_000,
      factor: 2.5,
      bootRepeat: 3,
      retries: 0,
    });
    expect(testLimitsOf({ boot_repeat: 5 })).toEqual({
      ...DEFAULTS,
      bootRepeat: 5,
    });
  });

  it("holds both time limits between one second and one hour, in whole milliseconds", () => {
    for (const field of ["test_timeout_ms", "suite_timeout_ms"]) {
      expect(accepts({ [field]: 1000 }), field).toBe(true);
      expect(accepts({ [field]: HOUR_MS }), field).toBe(true);
      expect(accepts({ [field]: 999 }), field).toBe(false);
      expect(accepts({ [field]: HOUR_MS + 1 }), field).toBe(false);
      expect(accepts({ [field]: 1500.5 }), field).toBe(false);
      expect(accepts({ [field]: "60000" }), field).toBe(false);
    }
  });

  it("holds the factor from 1 to 20, the repeat from 1 to 20 and the retries from 0 to 5", () => {
    expect(accepts({ timeout_factor: 1 })).toBe(true);
    expect(accepts({ timeout_factor: 20 })).toBe(true);
    expect(accepts({ timeout_factor: 0.99 })).toBe(false);
    expect(accepts({ timeout_factor: 20.5 })).toBe(false);
    expect(accepts({ boot_repeat: 1 })).toBe(true);
    expect(accepts({ boot_repeat: 20 })).toBe(true);
    expect(accepts({ boot_repeat: 0 })).toBe(false);
    expect(accepts({ boot_repeat: 21 })).toBe(false);
    expect(accepts({ boot_repeat: 2.5 })).toBe(false);
    expect(accepts({ retries: 0 })).toBe(true);
    expect(accepts({ retries: 5 })).toBe(true);
    expect(accepts({ retries: -1 })).toBe(false);
    expect(accepts({ retries: 6 })).toBe(false);
  });

  it("refuses an unknown field and a field set to undefined", () => {
    expect(accepts({ repeat: 3 })).toBe(false);
    expect(accepts({ retries: undefined })).toBe(false);
    expect(accepts(null)).toBe(false);
  });

  it("describes every field for the configure tool", () => {
    for (const field of Object.values(testLimitsSchema.shape))
      expect(field.description ?? "").not.toBe("");
  });
});

describe("parseLoadAverage", () => {
  it("reads the first field of /proc/loadavg", () => {
    expect(parseLoadAverage("0.52 0.58 0.59 1/1234 12345\n")).toBe(0.52);
    expect(parseLoadAverage("17.03 9.40 4.11 23/2101 99\n")).toBe(17.03);
    expect(parseLoadAverage("3")).toBe(3);
    expect(parseLoadAverage("  0.00 0.00 0.00")).toBe(0);
  });

  it("is undefined for a text that does not start with a number", () => {
    for (const text of ["", "\n", "load 0.5", "-1.00 0 0", ".5 0 0", "1.5x 0"])
      expect(parseLoadAverage(text), JSON.stringify(text)).toBeUndefined();
  });
});

describe("loadStretch", () => {
  it("is 1 up to one busy process per CPU", () => {
    expect(loadStretch(4, 8)).toBe(1);
    expect(loadStretch(8, 8)).toBe(1);
    expect(loadStretch(0, 8)).toBe(1);
  });

  it("is the load per CPU above that, at most 4", () => {
    expect(loadStretch(20, 8)).toBe(2.5);
    expect(loadStretch(72, 8)).toBe(4);
    expect(loadStretch(32, 8)).toBe(4);
    expect(loadStretch(8.01, 8)).toBe(1);
    expect(loadStretch(10, 3)).toBe(3.33);
  });

  it("is 1 when the load or the CPU count is unknown", () => {
    expect(loadStretch(undefined, 8)).toBe(1);
    expect(loadStretch(Number.NaN, 8)).toBe(1);
    expect(loadStretch(Number.POSITIVE_INFINITY, 8)).toBe(1);
    expect(loadStretch(20, 0)).toBe(1);
    expect(loadStretch(20, Number.NaN)).toBe(1);
  });
});

describe("timeLimitFor", () => {
  const base = { baseMs: 300_000, factor: 4, stretch: 1 };

  it("is the base without a recorded duration", () => {
    expect(timeLimitFor(base)).toBe(300_000);
    expect(timeLimitFor({ ...base, stretch: 2.5 })).toBe(750_000);
  });

  it("is the recorded duration times the factor", () => {
    expect(timeLimitFor({ ...base, recordedMs: 30_000 })).toBe(120_000);
    expect(timeLimitFor({ ...base, recordedMs: 5000, factor: 10 })).toBe(
      50_000,
    );
  });

  it("gives a quick test at least 20 seconds", () => {
    expect(timeLimitFor({ ...base, recordedMs: 2000 })).toBe(20_000);
    expect(timeLimitFor({ ...base, recordedMs: 0 })).toBe(20_000);
    expect(timeLimitFor({ ...base, recordedMs: 5000 })).toBe(20_000);
    expect(timeLimitFor({ ...base, recordedMs: 5001 })).toBe(20_004);
  });

  it("never passes the base, also when the base is under the floor", () => {
    expect(timeLimitFor({ ...base, recordedMs: 200_000 })).toBe(300_000);
    expect(timeLimitFor({ ...base, recordedMs: 1, baseMs: 5000 })).toBe(5000);
  });

  it("stretches the limit and its ceiling with the load", () => {
    const loaded = { ...base, stretch: 2.5 };
    expect(timeLimitFor({ ...loaded, recordedMs: 2000 })).toBe(50_000);
    expect(timeLimitFor({ ...loaded, recordedMs: 30_000 })).toBe(300_000);
    expect(timeLimitFor({ ...loaded, recordedMs: 200_000 })).toBe(750_000);
  });

  it("gives whole milliseconds, at most one hour", () => {
    const odd = { baseMs: 300_000, factor: 1.5, stretch: 1.33 };
    expect(timeLimitFor({ ...odd, recordedMs: 33_333 })).toBe(66_500);
    const slow = { baseMs: HOUR_MS, factor: 20, stretch: 4 };
    expect(timeLimitFor(slow)).toBe(HOUR_MS);
    expect(timeLimitFor({ ...slow, recordedMs: 600_000 })).toBe(HOUR_MS);
  });

  it("takes a stretch under 1, or one that is no number, as 1", () => {
    expect(timeLimitFor({ ...base, stretch: 0.5 })).toBe(300_000);
    expect(timeLimitFor({ ...base, stretch: Number.NaN })).toBe(300_000);
    const none = { ...base, stretch: 0 };
    expect(timeLimitFor({ ...none, recordedMs: 2000 })).toBe(20_000);
  });
});

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const buildable = {
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: [],
};
const split = {
  kind: "split" as const,
  glue: "join",
  children: [
    { title: "Left", goal: "left part" },
    { title: "Right", goal: "right part" },
  ],
};
const ran = (
  path: string,
  duration_ms: number,
  passed = true,
): InventionBuildOutcome => ({
  passed,
  files: path === "" ? [] : [{ path, sha256: "a".repeat(64), loc: 10 }],
  test_files: [],
  test_command: ["make", "test"],
  exit_code: passed ? 0 : 1,
  duration_ms,
});
const record = (node_id: string, outcome: InventionBuildOutcome) =>
  ({ kind: "record_build", node_id, outcome }) as const;
const know = (node_id: string) =>
  ({ kind: "record_knowledge", node_id, knowledge }) as const;
const apply = (ledger: InventionLedger, command: InventionCommand) => {
  const result = applyInventionCommand(ledger, command);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const planned: InventionCommand[] = [
  know("1"),
  { kind: "decide", node_id: "1", decision: split },
  know("1.1"),
  know("1.2"),
  { kind: "decide", node_id: "1.1", decision: buildable },
  { kind: "decide", node_id: "1.2", decision: buildable },
];
const built: InventionCommand[] = [
  ...planned,
  record("1.1", ran("left.c", 100_000)),
  record("1.2", ran("right.c", 150_000)),
  record("1", ran("", 50_000)),
];
const ledgerOf = (commands: readonly InventionCommand[]): InventionLedger =>
  commands.reduce(apply, startInvention("Thing", "make a thing"));

describe("suiteLimitFor", () => {
  const limits = { suiteTimeoutMs: 300_000, factor: 4 };

  it("is the configured limit while nothing is built or the builds are quick", () => {
    expect(suiteLimitFor(ledgerOf(planned), limits, 1)).toBe(300_000);
    const quick = ledgerOf([...planned, record("1.1", ran("left.c", 2000))]);
    expect(suiteLimitFor(quick, limits, 1)).toBe(300_000);
    expect(suiteLimitFor(quick, limits, 2.5)).toBe(750_000);
  });

  it("grows to the factor times the durations of the passing builds", () => {
    const ledger = ledgerOf(built);
    expect(suiteLimitFor(ledger, limits, 1)).toBe(1_200_000);
    expect(suiteLimitFor(ledger, { ...limits, factor: 2 }, 1)).toBe(600_000);
    expect(suiteLimitFor(ledger, limits, 2.5)).toBe(3_000_000);
  });

  it("leaves a failed build out of the sum", () => {
    const failed = record("1.2", ran("right.c", 900_000, false));
    const ledger = ledgerOf([...built, failed]);
    expect(ledger.nodes["1.2"]?.build?.passed).toBe(false);
    expect(suiteLimitFor(ledger, limits, 1)).toBe(600_000);
  });

  it("is at most one hour, and takes a stretch under 1 as 1", () => {
    const ledger = ledgerOf(built);
    expect(suiteLimitFor(ledger, limits, 4)).toBe(HOUR_MS);
    expect(suiteLimitFor(ledger, { ...limits, factor: 20 }, 1)).toBe(HOUR_MS);
    expect(suiteLimitFor(ledger, limits, 0.25)).toBe(1_200_000);
  });
});
