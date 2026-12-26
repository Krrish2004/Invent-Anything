import {
  historyModelMean,
  historyPlannerModelMean,
} from "../../domain/invention/inventionCostHistory.js";
import { DEFAULT_PLANNER_MODEL } from "../../domain/invention/inventionModels.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
// Type-only imports back to the tally: they are erased at build time, so the tally's value
// import of this file makes no import cycle.
import type { RunKind, Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const OPERATION = "invent";

/**
 * The model the next planner run is priced at, to pick the per-model cost estimate: the preset
 * planner's configured model, or the preset's default when none is named. A `small_model` does
 * not change it: a deep node tries the small model first, but any node can still end on the normal
 * model, so a run is priced at the normal model and the budget is not overrun. The price of that
 * choice: with only deep nodes left, IA stops once the budget has no room for one normal run,
 * though small runs would still fit. Nothing for a command planner, which carries no model,
 * without a planner, or when the config cannot be read.
 */
export const nextPlannerModel = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<string | undefined> => {
  const config = await context.store.readConfig?.(workspace, OPERATION);
  const planner = config?.ok === true ? config.value.planner : undefined;
  if (planner === undefined || planner.command !== undefined) return undefined;
  return planner.preset === undefined
    ? undefined
    : (planner.model ?? DEFAULT_PLANNER_MODEL);
};

/**
 * The mean cost of one run of this kind on this model: this run's runs on the model so far (the
 * entries' `spend_by_model`), else the model's remembered mean, else nothing.
 */
export const modelEstimate = (
  tally: Pick<Tally, "planned" | "dispatched" | "history">,
  kind: RunKind,
  model: string,
): number | undefined => {
  const entries = kind === "planner" ? tally.planned : tally.dispatched;
  const { usd, runs } = addSpend(
    ...entries.map((entry) => entry.spend_by_model?.[model]),
  );
  // Not `runs !== 0`: a name every object inherits, such as `toString`, adds up to NaN runs.
  if (runs > 0) return usd / runs;
  return kind === "planner"
    ? historyPlannerModelMean(tally.history, model)
    : historyModelMean(tally.history, model);
};
