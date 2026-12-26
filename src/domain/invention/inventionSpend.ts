import { z } from "zod";

/** What planner and builder runs cost, as claude reports it: US dollars, runs and tokens. */
export const inventionSpendSchema = z.strictObject({
  usd: z.number().min(0),
  runs: z.int().min(0),
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
});

/** Spend of one or more claude runs. */
export type InventionSpend = z.infer<typeof inventionSpendSchema>;

/** No spend. */
export const NO_SPEND: InventionSpend = {
  usd: 0,
  runs: 0,
  input_tokens: 0,
  output_tokens: 0,
};

/** The sum of the spends; an absent spend counts as none. */
export const addSpend = (
  ...spends: readonly (InventionSpend | undefined)[]
): InventionSpend =>
  spends.reduce<InventionSpend>(
    (total, spend) =>
      spend === undefined
        ? total
        : {
            usd: total.usd + spend.usd,
            runs: total.runs + spend.runs,
            input_tokens: total.input_tokens + spend.input_tokens,
            output_tokens: total.output_tokens + spend.output_tokens,
          },
    NO_SPEND,
  );

/** A call's budget: the dollars it may spend, and the estimated cost of one run before it has its own. */
export interface RunBudget {
  readonly budgetUsd?: number;
  readonly estimateUsd?: number;
}

/**
 * How many more claude runs may start under the budget, given what this call has spent and how
 * many runs are in flight. Each run in flight or starting counts at the estimate: this call's mean
 * cost per run once it has one, else the given estimate. Without a budget, or with no estimate yet,
 * the budget limits nothing but the spend itself.
 */
export const runsWithinBudget = (
  spent: InventionSpend,
  inFlight: number,
  budget: RunBudget,
): number => {
  const { budgetUsd } = budget;
  if (budgetUsd === undefined) return Number.POSITIVE_INFINITY;
  if (spent.usd >= budgetUsd) return 0;
  const estimate = spent.runs > 0 ? spent.usd / spent.runs : budget.estimateUsd;
  if (estimate === undefined || estimate <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((budgetUsd - spent.usd) / estimate) - inFlight);
};
