import { describe, expect, it } from "vitest";
import {
  HARDEN_STOPS,
  hardenResultSchema,
  hardenRoundSchema,
  hardenedLeafSchema,
  surveyVerdict,
  type HardenResult,
  type HardenRound,
  type HardenStop,
  type HardenedLeaf,
} from "./inventionHardenRounds.js";

const strengthened: HardenedLeaf = {
  node_id: "1.1",
  attempts: 2,
  strengthened: true,
  spend: { usd: 0.5, runs: 2, input_tokens: 10, output_tokens: 20 },
  restored: ["src/a.ts"],
  removed: ["notes.md"],
};
const stalled: HardenedLeaf = {
  node_id: "1.2",
  attempts: 0,
  strengthened: false,
  reason: "The builder could not start: claude was not found",
  not_started: true,
};
const round: HardenRound = {
  round: 1,
  surveyed: ["1.1", "1.2"],
  weak: ["1.1", "1.2"],
  strengthened: ["1.1"],
  still_weak: ["1.2"],
};
/** A round over the whole selection that finds no weak leaf. */
const dryRound: HardenRound = {
  round: 2,
  surveyed: ["1.1", "1.2"],
  weak: [],
  strengthened: [],
  still_weak: [],
};
const resultOf = (
  stopped: HardenStop,
  rounds: HardenRound[] = [dryRound],
): HardenResult => ({ rounds, stopped, survivors: [], leaves: [] });

describe("harden result schemas", () => {
  const accepts = (value: unknown): boolean =>
    hardenResultSchema.safeParse(value).success;

  it("accept a full result", () => {
    const full = {
      rounds: [round, dryRound],
      stopped: "no_progress",
      survivors: [
        {
          node_id: "1.2",
          file: "src/b.ts",
          line: 4,
          operator: "<-><=",
          column: 7,
          original: "<",
          replacement: "<=",
        },
        { node_id: "1.2", file: "src/b.ts", line: 9, operator: "n->n+1" },
      ],
      leaves: [strengthened, stalled],
    };
    expect(hardenResultSchema.parse(full)).toEqual(full);
  });

  it("accept every stop and refuse an unknown one", () => {
    for (const stopped of HARDEN_STOPS)
      expect(accepts(resultOf(stopped))).toBe(true);
    expect(accepts({ ...resultOf("dry"), stopped: "tired" })).toBe(false);
  });

  it("refuse an unknown key, a survivor on line 0 and a round 0", () => {
    const survivor = { node_id: "1", file: "a.ts", line: 1, operator: "x" };
    const withSurvivor = (extra: object) => ({
      ...resultOf("dry"),
      survivors: [{ ...survivor, ...extra }],
    });
    expect(accepts(withSurvivor({}))).toBe(true);
    expect(accepts(withSurvivor({ line: 0 }))).toBe(false);
    expect(accepts(withSurvivor({ column: 0 }))).toBe(false);
    expect(accepts(withSurvivor({ source: "x" }))).toBe(false);
    expect(accepts({ ...resultOf("dry"), spend: 1 })).toBe(false);
    const zero = hardenRoundSchema.safeParse({ ...round, round: 0 });
    expect(zero.success).toBe(false);
  });

  it("bound a leaf's attempts at 0 and take not_started only as true", () => {
    const leaf = { node_id: "1.1", attempts: 0, strengthened: false };
    const takes = (extra: object): boolean =>
      hardenedLeafSchema.safeParse({ ...leaf, ...extra }).success;
    expect(hardenedLeafSchema.parse(leaf)).toEqual(leaf);
    expect(takes({ attempts: -1 })).toBe(false);
    expect(takes({ attempts: 1.5 })).toBe(false);
    expect(takes({ not_started: true })).toBe(true);
    expect(takes({ not_started: false })).toBe(false);
    expect(takes({ passed: true })).toBe(false);
  });
});

describe("surveyVerdict", () => {
  const verdict = (over: Partial<Parameters<typeof surveyVerdict>[0]>) =>
    surveyVerdict({ round: 1, maxRounds: 4, dry: 0, weak: 0, ...over });

  it("counts the first dry round and goes on", () => {
    expect(verdict({})).toStrictEqual({ dry: 1 });
  });

  it("stops as dry at the second dry round in a row", () => {
    const second = verdict({ round: 2, dry: 1 });
    expect(second).toStrictEqual({ dry: 2, stop: "dry" });
    expect(verdict({ round: 4, dry: 1 }).stop).toBe("dry");
  });

  it("stops at the round limit when the last round is the first dry one", () => {
    const last = verdict({ round: 4 });
    expect(last).toStrictEqual({ dry: 1, stop: "round_limit" });
  });

  it("resets the dry count and goes on when leaves are weak with rounds left", () => {
    const weak = verdict({ round: 2, dry: 1, weak: 2 });
    expect(weak).toStrictEqual({ dry: 0 });
  });

  it("stops at the round limit when leaves are weak in the last round", () => {
    const last = verdict({ round: 4, weak: 1 });
    expect(last).toStrictEqual({ dry: 0, stop: "round_limit" });
    expect(verdict({ maxRounds: 1, weak: 1 }).stop).toBe("round_limit");
  });

  it("stops with the halt when leaves are weak and strengthening was halted", () => {
    const halted = verdict({ round: 2, weak: 1, halted: "budget" });
    expect(halted).toStrictEqual({ dry: 0, stop: "budget" });
    const last = verdict({ round: 4, weak: 1, halted: "not_started" });
    expect(last.stop).toBe("not_started");
  });

  it("keeps counting dry rounds after a halt when no leaf is weak", () => {
    const dry = verdict({ round: 2, halted: "budget" });
    expect(dry).toStrictEqual({ dry: 1 });
    expect(verdict({ halted: undefined })).toStrictEqual({ dry: 1 });
  });
});
