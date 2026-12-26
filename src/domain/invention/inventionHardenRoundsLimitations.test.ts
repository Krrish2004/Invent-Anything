import { describe, expect, it } from "vitest";
import {
  HARDEN_STOPS,
  hardenLimitations,
  type HardenResult,
  type HardenRound,
  type HardenStop,
} from "./inventionHardenRounds.js";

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
/** A follow-up round: only the leaf the round before strengthened is surveyed. */
const followUp: HardenRound = { ...dryRound, surveyed: ["1.1"] };
const resultOf = (
  stopped: HardenStop,
  rounds: HardenRound[] = [dryRound],
): HardenResult => ({ rounds, stopped, survivors: [], leaves: [] });

const STOP_LINES: Record<Exclude<HardenStop, "dry">, string> = {
  round_limit:
    "The 1 round(s) ran out before two rounds in a row found no weak leaf.",
  budget: "The builder spend reached max_usd, so IA stopped strengthening.",
  journal_error:
    "IA stopped strengthening because it could not record the run.",
  no_progress: "A round strengthened no leaf, so IA stopped.",
  not_started: "The builder could not start, so IA stopped; fix it and rerun.",
  cancelled: "The run was cancelled.",
};
const stillWeak = (id: string): string =>
  `Node ${id} is still weak; strengthen its tests by hand, or pass its equivalent mutants in ignore.`;

describe("hardenLimitations", () => {
  it("has none for a dry run", () => {
    expect(hardenLimitations(resultOf("dry"))).toEqual([]);
    expect(hardenLimitations(resultOf("dry", [round, dryRound]))).toEqual([]);
  });

  it("says why each other stop ended the run", () => {
    for (const stopped of HARDEN_STOPS) {
      if (stopped === "dry") continue;
      const lines = hardenLimitations(resultOf(stopped));
      expect(lines).toEqual([STOP_LINES[stopped]]);
    }
  });

  it("counts the rounds that ran out", () => {
    const rounds = [round, { ...round, round: 2 }, { ...dryRound, round: 3 }];
    expect(hardenLimitations(resultOf("round_limit", rounds))).toEqual([
      "The 3 round(s) ran out before two rounds in a row found no weak leaf.",
    ]);
  });

  it("names each leaf the last round left weak, after the stop line", () => {
    const earlier = { ...round, still_weak: ["1.1"] };
    const last = { ...round, round: 2, still_weak: ["1.2", "1.2.1"] };
    const result = resultOf("no_progress", [earlier, last]);
    expect(hardenLimitations(result)).toEqual([
      "A round strengthened no leaf, so IA stopped.",
      "Node 1.2 is still weak; strengthen its tests by hand, or pass its equivalent mutants in ignore.",
      stillWeak("1.2.1"),
    ]);
  });

  it("names a leaf an earlier round left weak when the run ends on a follow-up round", () => {
    const result = resultOf("round_limit", [round, followUp]);
    expect(hardenLimitations(result)).toEqual([
      "The 2 round(s) ran out before two rounds in a row found no weak leaf.",
      stillWeak("1.2"),
    ]);
  });

  it("names the leaves a halted round never reached, in first-surveyed order", () => {
    const first: HardenRound = {
      round: 1,
      surveyed: ["1.1", "1.2.1", "1.2.2"],
      weak: ["1.1", "1.2.1", "1.2.2"],
      strengthened: ["1.1"],
      still_weak: ["1.2.1", "1.2.2"],
    };
    const again = { ...followUp, weak: ["1.1"], still_weak: ["1.1"] };
    expect(hardenLimitations(resultOf("budget", [first, again]))).toEqual([
      STOP_LINES.budget,
      stillWeak("1.1"),
      stillWeak("1.2.1"),
      stillWeak("1.2.2"),
    ]);
  });

  it("drops a leaf once a later round surveys it and does not leave it weak", () => {
    const rounds = [round, followUp, { ...dryRound, round: 3 }];
    expect(hardenLimitations(resultOf("dry", rounds))).toEqual([]);
  });

  it("reports a run cancelled before its first round", () => {
    const result = resultOf("cancelled", []);
    expect(hardenLimitations(result)).toEqual(["The run was cancelled."]);
  });
});
