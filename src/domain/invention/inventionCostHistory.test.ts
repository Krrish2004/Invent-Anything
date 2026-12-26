import { describe, expect, it } from "vitest";

import {
  addToHistory,
  EMPTY_COST_HISTORY,
  historyMean,
  historyModelMean,
  historyPlannerModelMean,
  inventionCostHistorySchema,
} from "./inventionCostHistory.js";

const history = {
  planner: { usd: 1.2, runs: 2 },
  builder: { usd: 0, runs: 0 },
};

describe("inventionCostHistorySchema", () => {
  it("accepts a history and the empty history", () => {
    expect(inventionCostHistorySchema.parse(history)).toEqual(history);
    expect(inventionCostHistorySchema.parse(EMPTY_COST_HISTORY)).toEqual(
      EMPTY_COST_HISTORY,
    );
  });

  it.each([
    [{ planner: history.planner }],
    [{ ...history, extra: 1 }],
    [{ ...history, planner: { usd: -1, runs: 1 } }],
    [{ ...history, planner: { usd: 1, runs: 1.5 } }],
    [{ ...history, builder: { usd: "1", runs: 1 } }],
    ["nope"],
  ])("rejects %j", (value) => {
    expect(inventionCostHistorySchema.safeParse(value).success).toBe(false);
  });
});

describe("historyMean", () => {
  it("is usd over runs, or nothing without runs or history", () => {
    expect(historyMean(history, "planner")).toBeCloseTo(0.6, 9);
    expect(historyMean(history, "builder")).toBeUndefined();
    expect(historyMean(undefined, "planner")).toBeUndefined();
  });
});

describe("addToHistory", () => {
  it("adds runs and dollars per kind without changing the input", () => {
    const next = addToHistory(history, {
      planner: { usd: 0.3, runs: 1 },
      builder: { usd: 0.5, runs: 2 },
    });
    expect(next.planner.runs).toBe(3);
    expect(next.planner.usd).toBeCloseTo(1.5, 9);
    expect(next.builder).toEqual({ usd: 0.5, runs: 2 });
    expect(history.planner).toEqual({ usd: 1.2, runs: 2 });
  });
});

describe("per-model builder totals", () => {
  const withModels = {
    ...history,
    builder_by_model: {
      haiku: { usd: 0.1, runs: 2 },
      opus: { usd: 0, runs: 0 },
    },
  };

  it("parses files with and without builder_by_model", () => {
    expect(inventionCostHistorySchema.parse(withModels)).toEqual(withModels);
    expect(inventionCostHistorySchema.parse(history)).not.toHaveProperty(
      "builder_by_model",
    );
    expect(
      inventionCostHistorySchema.safeParse({
        ...history,
        builder_by_model: { haiku: { usd: -1, runs: 1 } },
      }).success,
    ).toBe(false);
  });

  it("gives the mean per model, or nothing for an unseen model", () => {
    expect(historyModelMean(withModels, "haiku")).toBeCloseTo(0.05, 9);
    expect(historyModelMean(withModels, "opus")).toBeUndefined();
    expect(historyModelMean(withModels, "sonnet")).toBeUndefined();
    expect(historyModelMean(history, "haiku")).toBeUndefined();
    expect(historyModelMean(undefined, "haiku")).toBeUndefined();
  });

  it("adds a run's per-model totals to the old ones without changing the input", () => {
    const run = {
      planner: { usd: 0, runs: 0 },
      builder: { usd: 0.6, runs: 2 },
      builder_by_model: {
        haiku: { usd: 0.1, runs: 1 },
        sonnet: { usd: 0.5, runs: 1 },
      },
    };
    const next = addToHistory(withModels, run);
    expect(next.builder_by_model?.haiku).toEqual({ usd: 0.2, runs: 3 });
    expect(next.builder_by_model?.sonnet).toEqual({ usd: 0.5, runs: 1 });
    expect(next.builder_by_model?.opus).toEqual({ usd: 0, runs: 0 });
    expect(withModels.builder_by_model.haiku).toEqual({ usd: 0.1, runs: 2 });
    expect(addToHistory(history, run).builder_by_model).toEqual(
      run.builder_by_model,
    );
    const { builder_by_model: _dropped, ...noModels } = run;
    expect(addToHistory(history, noModels)).not.toHaveProperty(
      "builder_by_model",
    );
  });
});

describe("decision faults per model", () => {
  it("sums faulted runs when either side has them, and old files parse", () => {
    const base = {
      ...history,
      builder_by_model: { haiku: { usd: 1, runs: 2, passed: 1 } },
    };
    expect(inventionCostHistorySchema.parse(base)).toEqual(base);
    const next = addToHistory(base, {
      ...history,
      builder_by_model: { haiku: { usd: 1, runs: 2, passed: 0, faulted: 2 } },
    });
    expect(next.builder_by_model?.haiku).toEqual({
      usd: 2,
      runs: 4,
      passed: 1,
      faulted: 2,
    });
    expect(
      inventionCostHistorySchema.safeParse({
        ...history,
        builder_by_model: { haiku: { usd: 1, runs: 1, faulted: -1 } },
      }).success,
    ).toBe(false);
  });
});

describe("passes per model", () => {
  const base = { ...history, builder_by_model: { haiku: { usd: 1, runs: 2 } } };

  it("parses an old file without passed and writes none when nothing has it", () => {
    expect(inventionCostHistorySchema.parse(base)).toEqual(base);
    const next = addToHistory(base, {
      ...history,
      builder_by_model: {
        haiku: { usd: 1, runs: 1 },
        opus: { usd: 2, runs: 1 },
      },
    });
    expect(next.builder_by_model).toEqual({
      haiku: { usd: 2, runs: 3 },
      opus: { usd: 2, runs: 1 },
    });
  });

  it("sums passed, treating absent as 0, when either side has it", () => {
    const old = addToHistory(base, {
      ...history,
      builder_by_model: { haiku: { usd: 1, runs: 1, passed: 1 } },
    });
    expect(old.builder_by_model?.haiku).toEqual({ usd: 2, runs: 3, passed: 1 });
    const both = addToHistory(old, {
      ...history,
      builder_by_model: { haiku: { usd: 1, runs: 1, passed: 0 } },
    });
    expect(both.builder_by_model?.haiku).toEqual({
      usd: 3,
      runs: 4,
      passed: 1,
    });
    expect(
      inventionCostHistorySchema.safeParse({
        ...history,
        builder_by_model: { haiku: { usd: 1, runs: 1, passed: -1 } },
      }).success,
    ).toBe(false);
  });
});

describe("per-model planner totals", () => {
  const base = {
    ...history,
    planner_by_model: { haiku: { usd: 0.1, runs: 2, decided: 1 } },
  };

  it("parses old files without them and files with them", () => {
    expect(inventionCostHistorySchema.parse(history)).toEqual(history);
    expect(inventionCostHistorySchema.parse(base)).toEqual(base);
    expect(
      inventionCostHistorySchema.safeParse({
        ...history,
        planner_by_model: { haiku: { usd: 1, runs: 1, extra: 1 } },
      }).success,
    ).toBe(false);
  });

  it("sums usd, runs and decided per model", () => {
    const next = addToHistory(base, {
      ...history,
      planner_by_model: {
        haiku: { usd: 0.2, runs: 3, decided: 3 },
        sonnet: { usd: 1, runs: 1 },
      },
    });
    expect(next.planner_by_model?.haiku?.runs).toBe(5);
    expect(next.planner_by_model?.haiku?.decided).toBe(4);
    expect(next.planner_by_model?.haiku?.usd).toBeCloseTo(0.3, 9);
    expect(next.planner_by_model?.sonnet).toEqual({ usd: 1, runs: 1 });
    expect(base.planner_by_model.haiku.runs).toBe(2);
  });

  it("adds nothing when neither side has any", () => {
    expect(addToHistory(history, history).planner_by_model).toBeUndefined();
  });
});

describe("addToHistory planner opus", () => {
  it("keeps opus apart from sonnet and haiku", () => {
    const base = {
      ...history,
      planner_by_model: {
        haiku: { usd: 0.1, runs: 1 },
        sonnet: { usd: 0.2, runs: 1 },
      },
    };
    const next = addToHistory(base, {
      planner: { usd: 0.9, runs: 2 },
      builder: { usd: 0, runs: 0 },
      planner_by_model: { opus: { usd: 0.9, runs: 2, decided: 2 } },
    });
    expect(next.planner_by_model?.opus).toEqual({
      usd: 0.9,
      runs: 2,
      decided: 2,
    });
    expect(next.planner_by_model?.sonnet).toEqual({ usd: 0.2, runs: 1 });
    expect(next.planner_by_model?.haiku).toEqual({ usd: 0.1, runs: 1 });
  });
});

describe("leaves and decision faults per planner model", () => {
  const old = {
    ...history,
    planner_by_model: { haiku: { usd: 0.5, runs: 2, decided: 1 } },
  };
  const run = {
    ...history,
    planner_by_model: {
      haiku: { usd: 0.25, runs: 2, decided: 2, leaves: 2, faulted: 1 },
    },
  };

  it("loads a file written before v19 and sums it without the new counts", () => {
    expect(inventionCostHistorySchema.parse(old)).toEqual(old);
    const next = addToHistory(old, old).planner_by_model?.haiku;
    expect(next).toEqual({ usd: 1, runs: 4, decided: 2 });
    expect(next).not.toHaveProperty("leaves");
    expect(next).not.toHaveProperty("faulted");
  });

  it("sums leaves and faulted when both sides have them", () => {
    expect(inventionCostHistorySchema.parse(run)).toEqual(run);
    expect(addToHistory(run, run).planner_by_model?.haiku).toEqual({
      usd: 0.5,
      runs: 4,
      decided: 4,
      leaves: 4,
      faulted: 2,
    });
    expect(run.planner_by_model.haiku.leaves).toBe(2);
  });

  it("treats absent as 0 when only one side has them", () => {
    const summed = { usd: 0.75, runs: 4, decided: 3, leaves: 2, faulted: 1 };
    expect(addToHistory(old, run).planner_by_model?.haiku).toEqual(summed);
    expect(addToHistory(run, old).planner_by_model?.haiku).toEqual(summed);
    const zeros = {
      ...history,
      planner_by_model: { haiku: { usd: 0, runs: 1, leaves: 0, faulted: 0 } },
    };
    expect(addToHistory(old, zeros).planner_by_model?.haiku).toEqual({
      usd: 0.5,
      runs: 3,
      decided: 1,
      leaves: 0,
      faulted: 0,
    });
  });

  it.each([
    [{ leaves: -1 }],
    [{ leaves: 1.5 }],
    [{ faulted: -1 }],
    [{ faulted: "1" }],
  ])("rejects a planner row with %j", (extra) => {
    const row = { usd: 1, runs: 1, ...extra };
    expect(
      inventionCostHistorySchema.safeParse({
        ...history,
        planner_by_model: { haiku: row },
      }).success,
    ).toBe(false);
  });
});

describe("historyPlannerModelMean", () => {
  const seen = {
    ...history,
    builder_by_model: { sonnet: { usd: 2, runs: 1 } },
    planner_by_model: {
      opus: { usd: 1.5, runs: 3, decided: 3 },
      haiku: { usd: 0, runs: 0 },
    },
  };

  it("is the model's usd over runs, or nothing for an unseen model", () => {
    expect(historyPlannerModelMean(seen, "opus")).toBe(0.5);
    expect(historyPlannerModelMean(seen, "haiku")).toBeUndefined();
    expect(historyPlannerModelMean(history, "opus")).toBeUndefined();
    expect(historyPlannerModelMean(undefined, "opus")).toBeUndefined();
  });

  it("reads the planner's rows only, and never an inherited key", () => {
    expect(historyPlannerModelMean(seen, "sonnet")).toBeUndefined();
    expect(historyModelMean(seen, "opus")).toBeUndefined();
    expect(historyPlannerModelMean(seen, "toString")).toBeUndefined();
    expect(historyModelMean(seen, "toString")).toBeUndefined();
  });
});
