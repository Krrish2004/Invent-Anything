import {
  addSpend,
  NO_SPEND,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";

/** What a node's planner attempts cost per model. */
export type PlanSpendByModel = Readonly<Record<string, InventionSpend>>;

/**
 * Add one planner attempt to the per-model spend: its cost when it reported one, else a run with
 * no dollars. An attempt of an unknown model (an explicit command) is not recorded.
 */
export const withAttempt = (
  byModel: PlanSpendByModel | undefined,
  model: string | undefined,
  cost: InventionSpend | undefined,
): PlanSpendByModel | undefined =>
  model === undefined
    ? byModel
    : {
        ...byModel,
        [model]: addSpend(byModel?.[model], cost ?? { ...NO_SPEND, runs: 1 }),
      };
