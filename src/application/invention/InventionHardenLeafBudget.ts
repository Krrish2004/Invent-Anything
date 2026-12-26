import {
  addSpend,
  runsWithinBudget,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";

/** The call cap and the spend already recorded before this leaf. */
export interface BuilderBudget {
  readonly maxUsd: number;
  readonly spent: InventionSpend;
}

export const builderBudgetReached = (
  budget: BuilderBudget | undefined,
  current?: InventionSpend,
): boolean =>
  budget !== undefined &&
  runsWithinBudget(addSpend(budget.spent, current), 0, {
    budgetUsd: budget.maxUsd,
  }) < 1;

export const BUILDER_BUDGET_REACHED =
  "The remaining max_usd does not cover another builder attempt.";
