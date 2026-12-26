import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** What a leaf's attempts have cost so far, in all and per model. */
export interface AttemptCosts {
  readonly spend?: InventionSpend;
  readonly byModel?: Readonly<Record<string, InventionSpend>>;
}

/**
 * Take the cost of the builder run on the node's brief and add it to `costs`, in the total and,
 * when the attempt's model is known, under that model. A run with no reported cost adds nothing.
 */
export const addAttemptCost = async (
  context: InventionServiceContext,
  at: { readonly workspace: string; readonly node_id: string },
  costs: AttemptCosts,
  model: string | undefined,
): Promise<AttemptCosts> => {
  const taken = await context.store.takeRunCost?.(
    at.workspace,
    at.node_id,
    "dispatch_invention",
  );
  if (taken?.ok !== true || taken.value === null) return costs;
  const cost = taken.value;
  const byModel =
    model === undefined
      ? costs.byModel
      : { ...costs.byModel, [model]: addSpend(costs.byModel?.[model], cost) };
  return {
    spend: addSpend(costs.spend, cost),
    ...(byModel !== undefined && { byModel }),
  };
};

/** The outcome fields for these costs: only those that exist. */
export const costFields = (costs: AttemptCosts) => ({
  ...(costs.spend !== undefined && { spend: costs.spend }),
  ...(costs.byModel !== undefined && { spend_by_model: { ...costs.byModel } }),
});
