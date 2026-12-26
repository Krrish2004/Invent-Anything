import { describe, expect, it } from "vitest";

import {
  BUDGET_DAY_MS,
  budgetLine,
  budgetSpend,
  budgetVerdict,
  inventionBudgetSchema,
  shareLeft,
  sumBudgetSpend,
  type BudgetSpend,
  type InventionBudget,
} from "./inventionBudget.js";

const NOW = new Date("2026-11-27T10:00:00.000Z");
/** The time `ms` milliseconds before `NOW`, as a journal row writes it. */
const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
/** A journal row as the budget reads it. */
type Row = { readonly at: string; readonly usd?: number };
const spent = (usd: number, day_usd = 0): BudgetSpend => ({ usd, day_usd });

describe("inventionBudgetSchema", () => {
  it("accepts a ceiling alone and a file with every field", () => {
    const full = {
      ceiling_usd: 40,
      per_day_usd: 10,
      shares: { mm: 0.5, "drivers/gpu": 0.25 },
    };
    expect(inventionBudgetSchema.parse({ ceiling_usd: 0.01 })).toEqual({
      ceiling_usd: 0.01,
    });
    expect(inventionBudgetSchema.parse(full)).toEqual(full);
    const most = { ceiling_usd: 1_000_000, shares: { mm: 1 } };
    expect(inventionBudgetSchema.safeParse(most).success).toBe(true);
  });

  it.each([
    {},
    { ceiling_usd: 40, per_day: 10 },
    { ceiling_usd: 40, celing_usd: 50 },
    { ceiling_usd: 0 },
    { ceiling_usd: -1 },
    { ceiling_usd: 1_000_000.01 },
    { ceiling_usd: "40" },
    { ceiling_usd: 40, per_day_usd: 0 },
    { ceiling_usd: 40, per_day_usd: 1_000_001 },
    { ceiling_usd: 40, shares: { mm: 1.01 } },
    { ceiling_usd: 40, shares: { mm: 0 } },
    { ceiling_usd: 40, shares: { "": 0.5 } },
    { ceiling_usd: 40, shares: { "mm/": 0.5 } },
    { ceiling_usd: 40, shares: { "./mm": 0.5 } },
    { ceiling_usd: 40, shares: { ".": 0.5 } },
    { ceiling_usd: 40, shares: { ["__proto__"]: 0.5 } },
    { ceiling_usd: 40, shares: { ["m".repeat(4097)]: 0.5 } },
    { ceiling_usd: 40, shares: ["mm"] },
  ])("refuses %j", (file) => {
    expect(inventionBudgetSchema.safeParse(file).success).toBe(false);
  });

  it("names a key that is spelt wrong, so the budget cannot silently not apply", () => {
    const file = { ceiling_usd: 40, per_day: 10 };
    const checked = inventionBudgetSchema.safeParse(file);
    if (checked.success) throw new Error("expected a refusal");
    expect(checked.error.issues[0]?.message).toContain("per_day");
  });

  it("names the folder of a share that is written in another spelling", () => {
    const file = { ceiling_usd: 40, shares: { "mm/": 0.5 } };
    const checked = inventionBudgetSchema.safeParse(file);
    if (checked.success) throw new Error("expected a refusal");
    expect(checked.error.issues[0]?.path).toEqual(["shares", "mm/"]);
  });
});

describe("budgetSpend", () => {
  it("adds every row and counts as recent only what is later than 24 hours ago", () => {
    const rows: Row[] = [
      { at: ago(BUDGET_DAY_MS + 1), usd: 1 },
      { at: ago(BUDGET_DAY_MS), usd: 2 },
      { at: ago(BUDGET_DAY_MS - 1), usd: 4 },
      { at: ago(0), usd: 8 },
    ];
    expect(budgetSpend(rows, NOW)).toEqual({ usd: 15, day_usd: 12 });
  });

  it("counts a row without dollars as 0 and a row with a broken time as recent", () => {
    const rows: Row[] = [
      { at: ago(1000) },
      { at: "yesterday", usd: 0.5 },
      { at: "", usd: 0.25 },
      { at: ago(2 * BUDGET_DAY_MS), usd: 3 },
    ];
    expect(budgetSpend(rows, NOW)).toEqual({ usd: 3.75, day_usd: 0.75 });
  });

  it("counts a row stamped after now as recent, and nothing for no rows", () => {
    const ahead: Row[] = [{ at: ago(-60_000), usd: 2 }];
    expect(budgetSpend(ahead, NOW)).toEqual({ usd: 2, day_usd: 2 });
    expect(budgetSpend([], NOW)).toEqual({ usd: 0, day_usd: 0 });
  });

  it("counts a value that is no amount as 0, so it cannot switch the budget off", () => {
    const rows: Row[] = [
      { at: ago(0), usd: Number.NaN },
      { at: ago(0), usd: -3 },
      { at: ago(0), usd: Number.POSITIVE_INFINITY },
      { at: ago(0), usd: 1.5 },
    ];
    expect(budgetSpend(rows, NOW)).toEqual({ usd: 1.5, day_usd: 1.5 });
  });
});

describe("sumBudgetSpend", () => {
  it("adds both amounts, and nothing is the sum of no parts", () => {
    expect(sumBudgetSpend([])).toEqual({ usd: 0, day_usd: 0 });
    expect(sumBudgetSpend([spent(1, 0.5), spent(2), spent(4, 4)])).toEqual({
      usd: 7,
      day_usd: 4.5,
    });
  });
});

describe("budgetVerdict", () => {
  const plain: InventionBudget = { ceiling_usd: 12 };
  const capped: InventionBudget = { ceiling_usd: 12, per_day_usd: 5 };

  it("has room under both limits and leaves the smaller rest", () => {
    expect(budgetVerdict(plain, spent(3, 3))).toStrictEqual({
      reached: false,
      left_usd: 9,
    });
    expect(budgetVerdict(capped, spent(3, 1)).left_usd).toBe(4);
    expect(budgetVerdict(capped, spent(10, 1)).left_usd).toBe(2);
    // Without a day cap the spend of the day limits nothing.
    expect(budgetVerdict(plain, spent(3, 100)).reached).toBe(false);
  });

  it("is reached at the ceiling, with the sentence about the ceiling", () => {
    expect(budgetVerdict(plain, spent(12))).toStrictEqual({
      reached: true,
      left_usd: 0,
      reason:
        "The project budget is used up: $12.00 spent of the $12.00 ceiling_usd in .ia/budget.json.",
    });
    expect(budgetVerdict(plain, spent(12.4)).reason).toBe(
      "The project budget is used up: $12.40 spent of the $12.00 ceiling_usd in .ia/budget.json.",
    );
    expect(budgetVerdict(plain, spent(11.99)).reached).toBe(false);
  });

  it("is reached at the day cap, with the sentence about the last 24 hours", () => {
    expect(budgetVerdict(capped, spent(7, 5.1))).toStrictEqual({
      reached: true,
      left_usd: 0,
      reason:
        "The day cap is used up: $5.10 spent in the last 24 hours of the $5.00 per_day_usd in .ia/budget.json.",
    });
    expect(budgetVerdict(capped, spent(7, 5)).reached).toBe(true);
    const under = budgetVerdict(capped, spent(7, 4.5));
    expect(under).toStrictEqual({ reached: false, left_usd: 0.5 });
  });

  it("names the ceiling when both limits are reached", () => {
    const both = budgetVerdict(capped, spent(13, 6));
    expect(both.reached).toBe(true);
    expect(both.left_usd).toBe(0);
    expect(both.reason).toBe(
      "The project budget is used up: $13.00 spent of the $12.00 ceiling_usd in .ia/budget.json.",
    );
  });
});

describe("shareLeft", () => {
  const budget: InventionBudget = {
    ceiling_usd: 40,
    shares: { mm: 0.5, "drivers/gpu": 0.25 },
  };

  it("is the folder's part of the ceiling less what the folder spent, never below 0", () => {
    expect(shareLeft(budget, "mm", spent(3.5))).toBe(16.5);
    expect(shareLeft(budget, "drivers/gpu", spent(10))).toBe(0);
    expect(shareLeft(budget, "drivers/gpu", spent(12))).toBe(0);
  });

  it("is undefined for a folder with no share and for a budget without shares", () => {
    expect(shareLeft(budget, "fs", spent(1))).toBeUndefined();
    expect(shareLeft(plainBudget(), "mm", spent(1))).toBeUndefined();
  });

  it("reads own entries only, so a folder such as toString has no share", () => {
    const parsed = inventionBudgetSchema.parse(budget);
    for (const name of ["toString", "constructor", "__proto__", "hasOwn"]) {
      expect(shareLeft(budget, name, spent(0)), name).toBeUndefined();
      expect(shareLeft(parsed, name, spent(0)), name).toBeUndefined();
    }
    expect(shareLeft(parsed, "mm", spent(0))).toBe(20);
  });
});

describe("budgetLine", () => {
  it("says what was spent of the ceiling", () => {
    expect(budgetLine(plainBudget(), spent(3.2, 1.1))).toBe(
      "Project budget: $3.20 of $40.00 spent.",
    );
  });

  it("adds the last 24 hours when the budget has a day cap", () => {
    const capped: InventionBudget = { ceiling_usd: 40, per_day_usd: 10 };
    expect(budgetLine(capped, spent(3.2, 1.1))).toBe(
      "Project budget: $3.20 of $40.00 spent, $1.10 of $10.00 in the last 24 hours.",
    );
  });
});

/** A budget with a ceiling of 40 dollars and nothing else. */
function plainBudget(): InventionBudget {
  return { ceiling_usd: 40 };
}
