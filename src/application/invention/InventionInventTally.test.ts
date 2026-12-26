import { describe, expect, it } from "vitest";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import {
  budgetBlocked,
  estimateOf,
  limitationsOf,
  recordDispatched,
  recordPlanned,
  remainingBudget,
  spendByKind,
  spentSoFar,
} from "./InventionInventTally.js";
import type { Tally } from "./InventionInventTally.js";

const spend = (usd: number) => ({
  usd,
  runs: 1,
  input_tokens: 0,
  output_tokens: 0,
});

interface TallyInput {
  readonly maxUsd?: number;
  readonly overBudget?: boolean;
  readonly stopEstimate?: number;
  readonly plannerModel?: string;
  readonly planned?: readonly number[];
  readonly dispatched?: readonly number[];
  readonly history?: {
    planner: { usd: number; runs: number };
    builder: { usd: number; runs: number };
    builder_by_model?: Record<string, { usd: number; runs: number }>;
    planner_by_model?: Record<string, { usd: number; runs: number }>;
  };
  readonly byModel?: readonly (readonly [string, number])[];
  /** This run's planner runs that name their model: the model and the dollars of each. */
  readonly plannedByModel?: readonly (readonly [string, number])[];
}

const onModel = ([model, usd]: readonly [string, number]) => ({
  spend: spend(usd),
  spend_by_model: { [model]: spend(usd) },
});

const tallyOf = (input: TallyInput = {}): Tally => {
  const {
    planned = [],
    dispatched = [],
    byModel = [],
    plannedByModel = [],
    ...rest
  } = input;
  return {
    planned: [
      ...planned.map((usd) => ({ spend: spend(usd) })),
      ...plannedByModel.map(onModel),
    ],
    dispatched: [
      ...dispatched.map((usd) => ({ spend: spend(usd) })),
      ...byModel.map(onModel),
    ],
    refusals: new Map<string, string>(),
    replans: { previous: new Map(), counts: new Map() },
    cancelled: false,
    ...rest,
  } as unknown as Tally;
};

const stopped = {
  phase: "partial",
  rounds: 3,
  stuck: false,
  ready: [] as string[],
};

const both = { planner: true, builder: true };
const planOnly = { planner: true, builder: false };

describe("budgetBlocked", () => {
  it("is false without a budget and without an earlier stop", () => {
    expect(budgetBlocked(tallyOf({ planned: [1] }), both)).toBe(false);
  });
  it("is true without a budget when the tally is already over budget", () => {
    expect(budgetBlocked(tallyOf({ overBudget: true }), both)).toBe(true);
  });
  it("is true without recomputing when already over budget", () => {
    const tally = tallyOf({ maxUsd: 100, overBudget: true, planned: [1] });
    expect(budgetBlocked(tally, both)).toBe(true);
    expect(tally.stopEstimate).toBeUndefined();
  });
  it("is false before any run has been spent", () => {
    const tally = tallyOf({ maxUsd: 1 });
    expect(budgetBlocked(tally, both)).toBe(false);
    expect(tally.overBudget).toBeUndefined();
  });
  it("is false when the cheapest estimate still fits, exactly at the budget", () => {
    const tally = tallyOf({ maxUsd: 2, planned: [1] });
    expect(budgetBlocked(tally, both)).toBe(false);
    expect(tally.overBudget).toBeUndefined();
    expect(tally.stopEstimate).toBeUndefined();
  });
  it("is true and records the estimate when the cheapest does not fit", () => {
    const tally = tallyOf({ maxUsd: 1.5, planned: [1], dispatched: [3] });
    expect(budgetBlocked(tally, both)).toBe(true);
    expect(tally.overBudget).toBe(true);
    expect(tally.stopEstimate).toBe(1);
  });
});

describe("limitationsOf budget texts", () => {
  it("names the spend and the budget", () => {
    const tally = tallyOf({ maxUsd: 2.5, overBudget: true, planned: [1.25] });
    expect(limitationsOf(tally, stopped)).toEqual([
      "The claude spend reached $1.25 of the $2.50 budget, so IA stopped.",
    ]);
  });
  it("shows a zero budget when none was set", () => {
    const tally = tallyOf({ overBudget: true, planned: [1] });
    expect(limitationsOf(tally, stopped)).toEqual([
      "The claude spend reached $1.00 of the $0.00 budget, so IA stopped.",
    ]);
  });
  it("names the estimate that stopped IA", () => {
    const tally = tallyOf({
      maxUsd: 2.5,
      overBudget: true,
      planned: [1.25],
      stopEstimate: 1.5,
    });
    expect(limitationsOf(tally, stopped)).toEqual([
      "The next claude run would cost about $1.50, and the spend is $1.25 of the $2.50 budget, so IA stopped.",
    ]);
  });
  it("shows a zero budget in the estimate text when none was set", () => {
    const tally = tallyOf({ overBudget: true, stopEstimate: 0.5 });
    expect(limitationsOf(tally, stopped)).toEqual([
      "The next claude run would cost about $0.50, and the spend is $0.00 of the $0.00 budget, so IA stopped.",
    ]);
  });
});

describe("remembered estimates", () => {
  const history = {
    planner: { usd: 1.2, runs: 2 },
    builder: { usd: 0, runs: 0 },
  };

  it("falls back to the history mean until this run has a run of the kind", () => {
    expect(estimateOf(tallyOf({ history }), "planner")).toBeCloseTo(0.6, 9);
    expect(estimateOf(tallyOf({ history }), "builder")).toBeUndefined();
    expect(estimateOf(tallyOf({ history, planned: [0.2] }), "planner")).toBe(
      0.2,
    );
    expect(estimateOf(tallyOf(), "planner")).toBeUndefined();
  });

  it("passes the remembered estimate with the budget", () => {
    const left = remainingBudget(tallyOf({ history, maxUsd: 0.5 }), "planner");
    expect(left.budgetUsd).toBe(0.5);
    expect(left.estimateUsd).toBeCloseTo(0.6, 9);
  });

  it("blocks on the remembered estimate before any spend", () => {
    const tally = tallyOf({ history, maxUsd: 0.5 });
    expect(budgetBlocked(tally, planOnly)).toBe(true);
    expect(tally.stopEstimate).toBeCloseTo(0.6, 9);
  });

  it("counts only the kinds that still have work", () => {
    // A real run: planner runs cost about $1.07 and builder runs $0.41; only planning was left.
    const remembered = {
      planner: { usd: 3.22, runs: 3 },
      builder: { usd: 0.82, runs: 2 },
    };
    const onlyPlanning = tallyOf({ history: remembered, maxUsd: 0.54 });
    expect(budgetBlocked(onlyPlanning, planOnly)).toBe(true);
    expect(onlyPlanning.stopEstimate).toBeCloseTo(3.22 / 3, 9);
    // With leaves to build too, the cheaper builder run still fits, so the budget is not the cause.
    const both_ = tallyOf({ history: remembered, maxUsd: 0.54 });
    expect(budgetBlocked(both_, both)).toBe(false);
    // A pending kind with no estimate yet could still run.
    const fresh = tallyOf({
      history: { ...remembered, builder: { usd: 0, runs: 0 } },
      maxUsd: 0.54,
    });
    expect(budgetBlocked(fresh, both)).toBe(false);
  });
});

describe("spendByKind", () => {
  it("charges nested runs and leaf reviews against the same remaining dollars", () => {
    const tally = tallyOf({ maxUsd: 2, planned: [0.25] });
    tally.nested = [
      {
        node_id: "1.1",
        path: "mm",
        pinned: false,
        moved: true,
        spend: spend(1.5),
      },
    ];
    expect(spendByKind(tally)).not.toHaveProperty("reviewer");
    recordDispatched(tally, [
      {
        node_id: "1.2",
        attempts: 1,
        passed: true,
        review: {
          rounds: 1,
          blocked: 0,
          lenses: [],
          findings: [],
          spend: spend(0.25),
        },
      },
    ]);
    expect(remainingBudget(tally, "planner").budgetUsd).toBe(0);
    expect(spentSoFar(tally)).toMatchObject({ usd: 2, runs: 3 });
    expect(spendByKind(tally)).toMatchObject({
      reviewer: spend(0.25),
      builder: { usd: 0, runs: 0 },
      nested: spend(1.5),
    });
  });

  it("splits planner and builder spend, adding up to the total", () => {
    const tally = tallyOf({ planned: [0.5, 0.25], dispatched: [0.125] });
    const split = spendByKind(tally);
    expect(split.planner).toMatchObject({ usd: 0.75, runs: 2 });
    expect(split.builder).toMatchObject({ usd: 0.125, runs: 1 });
    expect(split.planner.usd + split.builder.usd).toBe(spentSoFar(tally).usd);
  });

  it("gives zeros for a kind that never ran", () => {
    const split = spendByKind(tallyOf({ planned: [0.5] }));
    expect(split.builder).toEqual({
      usd: 0,
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
    });
  });
});

describe("per-model builder estimates", () => {
  const history = {
    planner: { usd: 1, runs: 1 },
    builder: { usd: 1, runs: 2 },
    builder_by_model: {
      haiku: { usd: 0.1, runs: 2 },
      opus: { usd: 0.9, runs: 1 },
    },
  };

  it("uses the model's remembered mean, else this run's, else the per-kind mean", () => {
    expect(estimateOf(tallyOf({ history }), "builder", "haiku")).toBeCloseTo(
      0.05,
      9,
    );
    expect(estimateOf(tallyOf({ history }), "builder", "opus")).toBeCloseTo(
      0.9,
      9,
    );
    // An unseen model falls back to the per-kind mean.
    expect(estimateOf(tallyOf({ history }), "builder", "sonnet")).toBeCloseTo(
      0.5,
      9,
    );
    expect(estimateOf(tallyOf({ history }), "builder")).toBeCloseTo(0.5, 9);
    // This run's own runs on the model win over the history.
    const run = tallyOf({ history, byModel: [["haiku", 0.2]] });
    expect(estimateOf(run, "builder", "haiku")).toBe(0.2);
  });

  it("keeps the builder's record out of a planner estimate and passes the model's mean with the budget", () => {
    expect(estimateOf(tallyOf({ history }), "planner", "haiku")).toBe(1);
    const left = remainingBudget(
      tallyOf({ history, maxUsd: 1 }),
      "builder",
      "haiku",
    );
    expect(left.estimateUsd).toBeCloseTo(0.05, 9);
  });
});

describe("per-model planner estimates", () => {
  const history = {
    planner: { usd: 2, runs: 8 },
    builder: { usd: 1, runs: 2 },
    builder_by_model: { opus: { usd: 4, runs: 1 } },
    planner_by_model: {
      haiku: { usd: 0.5, runs: 4 },
      opus: { usd: 3, runs: 2 },
    },
  };

  it("uses this run's runs on the model, else its remembered mean, else the per-kind mean", () => {
    // This run's own opus runs win over the history.
    const run = tallyOf({
      history,
      plannedByModel: [
        ["opus", 0.75],
        ["opus", 0.25],
      ],
    });
    expect(estimateOf(run, "planner", "opus")).toBe(0.5);
    // No opus run yet: opus's remembered mean, not the mean of this run's haiku runs.
    const small = tallyOf({ history, plannedByModel: [["haiku", 0.0625]] });
    expect(estimateOf(small, "planner", "opus")).toBe(1.5);
    expect(estimateOf(small, "planner", "haiku")).toBe(0.0625);
    // An unseen model falls back to the per-kind mean: this run's, else the remembered one.
    expect(estimateOf(small, "planner", "sonnet")).toBe(0.0625);
    expect(estimateOf(tallyOf({ history }), "planner", "sonnet")).toBe(0.25);
    expect(estimateOf(tallyOf({ history }), "planner")).toBe(0.25);
    expect(estimateOf(tallyOf(), "planner", "opus")).toBeUndefined();
  });

  it("keeps the planner's and the builder's records of one model apart", () => {
    const run = tallyOf({ history, byModel: [["haiku", 3]] });
    expect(estimateOf(run, "planner", "haiku")).toBe(0.125);
    expect(estimateOf(run, "builder", "haiku")).toBe(3);
    expect(estimateOf(tallyOf({ history }), "builder", "opus")).toBe(4);
    expect(estimateOf(tallyOf({ history }), "builder", "haiku")).toBe(0.5);
  });

  it("passes the planner model's mean with the budget", () => {
    const tally = tallyOf({ history, maxUsd: 2 });
    expect(remainingBudget(tally, "planner", "opus")).toEqual({
      budgetUsd: 2,
      estimateUsd: 1.5,
    });
    expect(remainingBudget(tally, "planner").estimateUsd).toBe(0.25);
    const unbounded = tallyOf({ history });
    expect(remainingBudget(unbounded, "planner", "opus")).toEqual({});
  });

  it("blocks on the planner model's mean once the tally knows the model", () => {
    // The per-kind mean of $0.25 fits a $1 budget; an opus run at $1.50 does not.
    const perKind = tallyOf({ history, maxUsd: 1 });
    expect(budgetBlocked(perKind, planOnly)).toBe(false);
    const priced = tallyOf({ history, maxUsd: 1, plannerModel: "opus" });
    expect(budgetBlocked(priced, planOnly)).toBe(true);
    expect(priced.stopEstimate).toBe(1.5);
    expect(limitationsOf(priced, stopped)).toEqual([
      "The next claude run would cost about $1.50, and the spend is $0.00 of the $1.00 budget, so IA stopped.",
    ]);
  });

  it("still prices a pending builder run per kind", () => {
    // The builder's own opus record ($4) is not asked for: its per-kind mean of $0.50 fits.
    const tally = tallyOf({ history, maxUsd: 1, plannerModel: "opus" });
    expect(budgetBlocked(tally, both)).toBe(false);
    expect(tally.overBudget).toBeUndefined();
  });
});

describe("stalled runs", () => {
  it("reports run faults first without blaming the decision or the build", () => {
    const tally = tallyOf();
    const stalled = { class: "host_short" as const };
    const row = { node_id: "1", attempts: 0, stalled };
    expect(recordDispatched(tally, [{ ...row, passed: false }])).toBe(0);
    expect(
      recordPlanned(tally, [{ ...row, node_id: "2", decided: null }]),
    ).toBe(0);
    expect(tally.refusals.size).toBe(0);
    const end = { phase: "building", rounds: 1, stuck: true, ready: ["1"] };
    expect(limitationsOf(tally, end)).toEqual([
      stalledNote("1", stalled),
      stalledNote("2", stalled),
    ]);
  });
});

describe("recordPlanned order stamps", () => {
  const leaf = (node_id: string) => ({
    node_id,
    attempts: 1,
    decided: "buildable" as const,
  });
  const built = (node_id: string) => ({ node_id, attempts: 1, passed: true });

  it("stamps each planned entry with the dispatched rows recorded before it", () => {
    const tally = tallyOf();
    expect(recordPlanned(tally, [leaf("1.1"), leaf("1.2")])).toBe(2);
    expect(tally.plannedAt).toEqual([0, 0]);
    expect(recordDispatched(tally, [built("1.1"), built("1.2")])).toBe(2);
    // A replan recorded after two builds: it comes after both of them.
    recordPlanned(tally, [leaf("1.1")]);
    expect(tally.plannedAt).toEqual([0, 0, 2]);
    expect(tally.planned).toHaveLength(3);
  });

  it("stamps an entry whose planner could not start too, one stamp per entry", () => {
    const tally = tallyOf();
    const refused = {
      node_id: "1",
      attempts: 0,
      decided: null,
      not_started: true as const,
      reason: "claude is missing",
    };
    expect(recordPlanned(tally, [refused, leaf("1.1")])).toBe(1);
    expect(tally.plannedAt).toEqual([0, 0]);
    expect(tally.planned).toHaveLength(2);
  });
});
