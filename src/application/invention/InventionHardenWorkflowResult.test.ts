import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { HardenRound } from "../../domain/invention/inventionHardenRounds.js";
import { err } from "../../domain/result.js";
import {
  briefOf,
  hardenFake,
  hardenRequest,
  journalRow,
  stillWeak,
  survivorSites,
} from "./InventionHardenWorkflow.fixture.js";
import { hardenOutcome } from "./InventionHardenWorkflowResult.js";

/** What a hardening call gathered, as `hardenOutcome` takes it. */
type Gathered = Parameters<typeof hardenOutcome>[2];

const SPEND = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 20 };
const NO_PROGRESS = "A round strengthened no leaf, so IA stopped.";

/** A round that surveyed both leaves and left those in `weak` weak. */
const surveyedBoth = (weak: string[]): HardenRound => ({
  round: 1,
  surveyed: ["1.1", "1.2"],
  weak,
  strengthened: [],
  still_weak: weak,
});

/** A call that stopped after one round that left both leaves weak. */
const stuck = (over: Partial<Gathered> = {}): Gathered => ({
  rounds: [surveyedBoth(["1.1", "1.2"])],
  stopped: "no_progress",
  leaves: [],
  briefs: new Map(),
  notes: [],
  ...over,
});

/** The result of the call on the fake workspace; an error fails the test. */
const outcome = async (
  fake: ReturnType<typeof hardenFake>,
  gathered: Gathered,
  over: Record<string, unknown> = {},
) => {
  const request = hardenRequest(over);
  const result = await hardenOutcome(fake.context, request, gathered);
  if (!result.ok) throw result.error;
  return result.value;
};

/** The survivors the result lists for a leaf whose tests killed `killed` of four mutants. */
const listed = (id: string, killed: number) =>
  survivorSites(id, killed).map((site) => ({ node_id: id, ...site }));

describe("hardenOutcome survivors", () => {
  it("takes them from each weak leaf's latest journal row for its current build", async () => {
    const fake = hardenFake([]);
    fake.journal.push(
      { ...journalRow("1.1", 0), build_id: 7 },
      journalRow("1.1", 0),
      journalRow("1.1", 2),
      journalRow("1.2", 3),
    );
    const result = await outcome(fake, stuck());
    expect(result.harden.survivors).toEqual([
      ...listed("1.1", 2),
      ...listed("1.2", 3),
    ]);
    expect(result.harden.survivors).toHaveLength(3);
  });

  it("lists the leaves still weak only, without the mutants the request ignores", async () => {
    const fake = hardenFake([]);
    fake.journal.push(journalRow("1.1", 2), journalRow("1.2", 3));
    const ignore = [
      {
        file: "1.1.ts",
        line: 1,
        operator: "===->!==",
        reason: "equivalent: both sides are the same constant",
      },
    ];
    const gathered = stuck({ rounds: [surveyedBoth(["1.1"])] });
    const result = await outcome(fake, gathered, { ignore });
    expect(result.harden.survivors).toEqual([
      { node_id: "1.1", file: "1.1.ts", line: 2, operator: "===->!==" },
    ]);
  });

  it("lists none when the store keeps no journal", async () => {
    const fake = hardenFake([], { store: { readSurveyRows: undefined } });
    const result = await outcome(fake, stuck());
    expect(result.harden.survivors).toEqual([]);
    expect(result.limitations).toEqual([
      NO_PROGRESS,
      stillWeak("1.1"),
      stillWeak("1.2"),
    ]);
  });

  it("lists none, and says so, when the journal cannot be read", async () => {
    const failure = new AnalysisInputError("read", { userMessage: "gone" });
    const fake = hardenFake([], {
      store: { readSurveyRows: async () => err(failure) },
    });
    const result = await outcome(fake, stuck());
    expect(result.harden.survivors).toEqual([]);
    expect(result.limitations?.at(-1)).toBe(
      "The survey journal could not be read, so the surviving mutants are not listed: gone",
    );
  });
});

describe("hardenOutcome", () => {
  it("returns the briefs of the leaves still weak, in the order they were first surveyed", async () => {
    const briefs = new Map([
      ["1.2", briefOf("1.2", 1)],
      ["1", "# A brief of a node that is not weak"],
      ["1.1", briefOf("1.1", 2)],
    ]);
    const result = await outcome(hardenFake([]), stuck({ briefs }));
    expect(result.briefs).toEqual([briefOf("1.1", 2), briefOf("1.2", 1)]);
    const one = stuck({ briefs, rounds: [surveyedBoth(["1.2"])] });
    const only = await outcome(hardenFake([]), one);
    expect(only.briefs).toEqual([briefOf("1.2", 1)]);
  });

  it("adds up the spend of the strengthenings and says each limitation once", async () => {
    const leaf = { node_id: "1.1", attempts: 1, strengthened: false };
    const gathered = stuck({
      leaves: [{ ...leaf, spend: SPEND }, leaf, { ...leaf, spend: SPEND }],
      notes: ["a rebuild line", "a rebuild line", "a survey line"],
    });
    const result = await outcome(hardenFake([]), gathered);
    expect(result.spend).toEqual({
      usd: 1,
      runs: 2,
      input_tokens: 20,
      output_tokens: 40,
    });
    expect(result.limitations).toEqual([
      NO_PROGRESS,
      stillWeak("1.1"),
      stillWeak("1.2"),
      "a rebuild line",
      "a survey line",
    ]);
    expect(result.harden.leaves).toHaveLength(3);
  });

  it("leaves spend and limitations out of a dry result, and projects the ledger", async () => {
    const rounds = [surveyedBoth([]), { ...surveyedBoth([]), round: 2 }];
    const gathered = stuck({ rounds, stopped: "dry" });
    const result = await outcome(hardenFake([]), gathered);
    expect(result.harden).toEqual({
      rounds,
      stopped: "dry",
      survivors: [],
      leaves: [],
    });
    expect(result.briefs).toEqual([]);
    expect(result).not.toHaveProperty("spend");
    expect(result).not.toHaveProperty("limitations");
    expect(result).toMatchObject({ name: "Thing", revision: 1 });
  });

  it("returns a failed ledger read as the error", async () => {
    const failure = new AnalysisInputError("read", { userMessage: "gone" });
    const fake = hardenFake([], { store: { read: async () => err(failure) } });
    const result = await hardenOutcome(fake.context, hardenRequest(), stuck());
    expect(!result.ok && result.error).toBe(failure);
  });
});
