import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { stopsCall } from "./InventionDispatchTypes.js";

type Dispatched = NonNullable<InventionResult["dispatched"]>;

/** Attempts and passes of one builder model; `faulted` attempts failed on the planner's decision. */
export interface ModelPasses {
  readonly runs: number;
  readonly passed: number;
  readonly faulted?: number;
}

/**
 * Per builder model, the attempts it ran and the leaves it passed: a passed leaf gives one pass to
 * the model of its last attempt only, and a decision-fault leaf marks its last attempt faulted, so
 * the planner's mistakes do not count against the builder. Entries that never started count nothing.
 */
export const modelPasses = (
  dispatched: Dispatched,
): ReadonlyMap<string, ModelPasses> => {
  const tally = new Map<string, ModelPasses>();
  for (const entry of dispatched) {
    if (stopsCall(entry)) continue;
    const models = entry.models ?? [];
    models.forEach((model, index) => {
      const seen = tally.get(model) ?? { runs: 0, passed: 0 };
      const last = index === models.length - 1;
      const faulted =
        (seen.faulted ?? 0) + (last && entry.decision_fault === true ? 1 : 0);
      tally.set(model, {
        runs: seen.runs + 1,
        passed: seen.passed + (entry.passed && last ? 1 : 0),
        ...(faulted > 0 && { faulted }),
      });
    });
  }
  return tally;
};

/** This run's tally for the builder's small model, when it ran at least once. */
export const smallModelPasses = (
  dispatched: Dispatched,
  smallModel: string | undefined,
): InventionResult["small_model_passes"] => {
  const seen =
    smallModel === undefined
      ? undefined
      : modelPasses(dispatched).get(smallModel);
  return seen === undefined || smallModel === undefined
    ? undefined
    : { model: smallModel, passed: seen.passed, runs: seen.runs };
};

/** The builder's configured small model; nothing without a config or a small model. */
export const smallModelOf = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<string | undefined> => {
  const config = await context.store.readConfig?.(workspace, "invent");
  return config?.ok ? config.value?.builder?.small_model : undefined;
};
