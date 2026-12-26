import { describe, expect, it } from "vitest";
import {
  addSpend,
  inventionSpendSchema,
  NO_SPEND,
  runsWithinBudget,
} from "./inventionSpend.js";

const base = { usd: 1, runs: 1, input_tokens: 1, output_tokens: 1 };

describe("inventionSpendSchema bounds", () => {
  it.each(["usd", "runs", "input_tokens", "output_tokens"] as const)(
    "accepts 0 and refuses -1 for %s",
    (field) => {
      expect(
        inventionSpendSchema.safeParse({ ...base, [field]: 0 }).success,
      ).toBe(true);
      expect(
        inventionSpendSchema.safeParse({ ...base, [field]: 1 }).success,
      ).toBe(true);
      expect(
        inventionSpendSchema.safeParse({ ...base, [field]: -1 }).success,
      ).toBe(false);
    },
  );

  it("refuses a tiny negative cost and a fractional count", () => {
    expect(
      inventionSpendSchema.safeParse({ ...base, usd: -0.01 }).success,
    ).toBe(false);
    expect(inventionSpendSchema.safeParse({ ...base, runs: 0.5 }).success).toBe(
      false,
    );
  });
});

describe("runsWithinBudget", () => {
  const spent = (usd: number, runs: number) => ({ ...NO_SPEND, usd, runs });

  it("limits nothing without a budget, and nothing more without an estimate", () => {
    expect(runsWithinBudget(spent(5, 2), 0, {})).toBe(Infinity);
    expect(runsWithinBudget(NO_SPEND, 2, { budgetUsd: 1 })).toBe(Infinity);
    expect(
      runsWithinBudget(NO_SPEND, 0, { budgetUsd: 1, estimateUsd: 0 }),
    ).toBe(Infinity);
  });

  it("stops at the budget and counts each run in flight at the estimate", () => {
    expect(runsWithinBudget(spent(1, 1), 0, { budgetUsd: 1 })).toBe(0);
    // 3.00 left at 1.00 a run (this call's mean) is three runs; two in flight leave one.
    expect(runsWithinBudget(spent(2, 2), 0, { budgetUsd: 5 })).toBe(3);
    expect(runsWithinBudget(spent(2, 2), 2, { budgetUsd: 5 })).toBe(1);
    expect(runsWithinBudget(spent(2, 2), 4, { budgetUsd: 5 })).toBe(0);
    // Before this call's first run, the given estimate decides.
    expect(
      runsWithinBudget(NO_SPEND, 0, { budgetUsd: 1, estimateUsd: 0.6 }),
    ).toBe(1);
    expect(
      runsWithinBudget(NO_SPEND, 0, { budgetUsd: 0.5, estimateUsd: 0.6 }),
    ).toBe(0);
    // Once this call has run, its own mean replaces the given estimate.
    expect(
      runsWithinBudget(spent(0.2, 1), 0, { budgetUsd: 1, estimateUsd: 5 }),
    ).toBe(4);
  });
});

describe("addSpend", () => {
  it("sums spends and skips absent ones", () => {
    expect(addSpend(base, undefined, base)).toEqual({
      usd: 2,
      runs: 2,
      input_tokens: 2,
      output_tokens: 2,
    });
    expect(addSpend()).toEqual(NO_SPEND);
  });
});
