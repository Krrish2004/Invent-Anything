import { z } from "zod";

import { nestedFolder } from "./inventionNestedSource.js";
import type { InventionRunRow } from "./inventionRunJournal.js";

/** The most a ceiling or a day cap may be, in US dollars. */
const MAX_USD = 1_000_000;

const dollarLimit = z.number().positive().max(MAX_USD);
const share = z.number().positive().max(1);

/** A share is keyed by the folder as its nested leaf lists it; any other spelling would never apply, and `.` names the workspace itself, which no nested invention can hold. */
const shareFolder = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (path) => path !== "." && nestedFolder(path) === path,
    "must be the folder as its leaf lists it: not the workspace itself, no leading ./, no trailing slash",
  );

/** Whether `value` holds an own `__proto__` key, which a record parse skips before any key schema runs. */
const holdsProtoKey = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.hasOwn(value, "__proto__");

/** The shares record behind that guard: a budget file with an own `__proto__` share key is refused, never a share dropped in silence. */
const shares = z
  .custom<Record<string, number>>(
    (value) => !holdsProtoKey(value),
    "cannot be __proto__: a share under it would be dropped",
  )
  .pipe(z.record(shareFolder, share));

/**
 * The project budget, written by the user in `.ia/budget.json` of the root workspace: a ceiling
 * for everything the project spends, an optional cap for any 24 hours, and optional shares, each
 * the part of the ceiling one nested invention may use, keyed by its folder. Strict on purpose: a
 * key that is spelt wrong must be an error, never a budget that silently does not apply.
 */
export const inventionBudgetSchema = z.strictObject({
  ceiling_usd: dollarLimit,
  per_day_usd: dollarLimit.exactOptional(),
  shares: shares.exactOptional(),
});

/** Inferred type of {@link inventionBudgetSchema}. */
export type InventionBudget = z.infer<typeof inventionBudgetSchema>;

/** The window of the day cap: any 24 hours, in milliseconds. */
export const BUDGET_DAY_MS = 86_400_000;

/** What was spent, in US dollars: in all, and in the last 24 hours. */
export interface BudgetSpend {
  readonly usd: number;
  readonly day_usd: number;
}

const NOTHING_SPENT: BudgetSpend = { usd: 0, day_usd: 0 };

/** The sum of the spends; no spends add up to nothing. */
export const sumBudgetSpend = (parts: readonly BudgetSpend[]): BudgetSpend =>
  parts.reduce<BudgetSpend>(
    (total, part) => ({
      usd: total.usd + part.usd,
      day_usd: total.day_usd + part.day_usd,
    }),
    NOTHING_SPENT,
  );

/** The dollars of a row; a row without them, or with a value that is no amount, counts 0. */
const amountOf = (usd: number | undefined): number =>
  usd !== undefined && Number.isFinite(usd) && usd > 0 ? usd : 0;

/**
 * What journal rows add up to: `usd` over every row, `day_usd` over the rows written later than
 * 24 hours before `now`. A row whose `at` is no date counts as recent: a row that cannot be dated
 * may hold work back a day too long, but it never lets the day cap be passed.
 */
export const budgetSpend = (
  rows: readonly Pick<InventionRunRow, "at" | "usd">[],
  now: Date,
): BudgetSpend => {
  const since = now.getTime() - BUDGET_DAY_MS;
  return sumBudgetSpend(
    rows.map((row) => {
      const usd = amountOf(row.usd);
      const at = Date.parse(row.at);
      const recent = Number.isNaN(at) || at > since;
      return { usd, day_usd: recent ? usd : 0 };
    }),
  );
};

/** Whether the budget is used up, the dollars left before it is, and the sentence to refuse with. */
export interface BudgetVerdict {
  readonly reached: boolean;
  readonly left_usd: number;
  readonly reason?: string;
}

const dollars = (usd: number): string => `$${usd.toFixed(2)}`;

/** Why the budget stops work, the ceiling first; undefined while both limits have room. */
const reachedReason = (
  budget: InventionBudget,
  spend: BudgetSpend,
): string | undefined => {
  const { ceiling_usd: ceiling, per_day_usd: perDay } = budget;
  if (spend.usd >= ceiling)
    return `The project budget is used up: ${dollars(spend.usd)} spent of the ${dollars(ceiling)} ceiling_usd in .ia/budget.json.`;
  if (perDay !== undefined && spend.day_usd >= perDay)
    return `The day cap is used up: ${dollars(spend.day_usd)} spent in the last 24 hours of the ${dollars(perDay)} per_day_usd in .ia/budget.json.`;
  return undefined;
};

/**
 * The budget against the spend. It is reached when the spend is at or over the ceiling, or the
 * spend of the last 24 hours is at or over the day cap. `left_usd` is the smaller of what the two
 * limits leave, never below 0; `reason` is set only when the budget is reached.
 */
export const budgetVerdict = (
  budget: InventionBudget,
  spend: BudgetSpend,
): BudgetVerdict => {
  const { ceiling_usd: ceiling, per_day_usd: perDay } = budget;
  const underCeiling = ceiling - spend.usd;
  const underDayCap =
    perDay === undefined ? underCeiling : perDay - spend.day_usd;
  const reason = reachedReason(budget, spend);
  return {
    reached: reason !== undefined,
    left_usd: Math.max(0, Math.min(underCeiling, underDayCap)),
    ...(reason !== undefined && { reason }),
  };
};

/**
 * The dollars left of a nested invention's share: its part of the ceiling less what its folder
 * spent, never below 0. Undefined when the budget names no share for the folder; only an own
 * entry counts, so a folder called `toString` has none.
 */
export const shareLeft = (
  budget: InventionBudget,
  folder: string,
  spend: BudgetSpend,
): number | undefined => {
  const { shares } = budget;
  if (shares === undefined || !Object.hasOwn(shares, folder)) return undefined;
  const part = shares[folder];
  if (part === undefined) return undefined;
  return Math.max(0, budget.ceiling_usd * part - spend.usd);
};

/** One line about the budget for a person: what was spent of the ceiling and, with a day cap, of the last 24 hours. */
export const budgetLine = (
  budget: InventionBudget,
  spend: BudgetSpend,
): string => {
  const total = `Project budget: ${dollars(spend.usd)} of ${dollars(budget.ceiling_usd)} spent`;
  return budget.per_day_usd === undefined
    ? `${total}.`
    : `${total}, ${dollars(spend.day_usd)} of ${dollars(budget.per_day_usd)} in the last 24 hours.`;
};
