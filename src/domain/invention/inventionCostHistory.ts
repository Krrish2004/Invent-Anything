import { z } from "zod";

const kindCostSchema = z.strictObject({
  usd: z.number().min(0),
  runs: z.int().min(0),
});

/**
 * A model's builder totals; `passed` counts runs whose leaf passed (absent before v15), `faulted`
 * runs that failed on the planner's decision rather than the build (absent before v16).
 */
const modelCostSchema = kindCostSchema.extend({
  passed: z.int().min(0).exactOptional(),
  faulted: z.int().min(0).exactOptional(),
});

/**
 * A model's planner totals; `decided` counts nodes its last attempt decided, absent in older files.
 * Since v19 (absent before): `leaves` counts the nodes it decided as buildable, and `faulted` the
 * builds that failed on one of those decisions, so planner models compare on decision faults per
 * leaf. A leaf built again on the same decision can fault again, so `faulted` can pass `leaves`.
 */
const plannerModelSchema = kindCostSchema.extend({
  decided: z.int().min(0).exactOptional(),
  leaves: z.int().min(0).exactOptional(),
  faulted: z.int().min(0).exactOptional(),
});

type KindCost = z.infer<typeof kindCostSchema>;
type ModelCost = z.infer<typeof modelCostSchema>;
type PlannerModel = z.infer<typeof plannerModelSchema>;

/** `.ia/costs.json`: what planner and builder runs cost across invent runs. */
export const inventionCostHistorySchema = z.strictObject({
  planner: kindCostSchema,
  builder: kindCostSchema,
  /** Builder totals per model, for preset builders; absent in files written before v13. */
  builder_by_model: z.record(z.string(), modelCostSchema).exactOptional(),
  /** Planner totals per model, for preset planners; absent in files written before v16. */
  planner_by_model: z.record(z.string(), plannerModelSchema).exactOptional(),
});

export type InventionCostHistory = z.infer<typeof inventionCostHistorySchema>;

/** What the history file held: the history (empty when absent or unusable) and why it was unusable. */
export interface InventionCostHistoryRead {
  readonly history: InventionCostHistory;
  readonly problem?: string;
}

/** No runs seen yet. */
export const EMPTY_COST_HISTORY: InventionCostHistory = {
  planner: { usd: 0, runs: 0 },
  builder: { usd: 0, runs: 0 },
};

/** The mean cost of one run of this kind, or nothing before any run was seen. */
export const historyMean = (
  history: InventionCostHistory | undefined,
  kind: "planner" | "builder",
): number | undefined => meanOf(history?.[kind]);

/** The mean cost of one builder run on this model, or nothing before any run on it was seen. */
export const historyModelMean = (
  history: InventionCostHistory | undefined,
  model: string,
): number | undefined => meanOf(ownRow(history?.builder_by_model, model));

/** The mean cost of one planner run on this model, or nothing before any run on it was seen. */
export const historyPlannerModelMean = (
  history: InventionCostHistory | undefined,
  model: string,
): number | undefined => meanOf(ownRow(history?.planner_by_model, model));

/** The model's own row: a name such as `toString` finds nothing, not what every object inherits. */
const ownRow = <T>(
  rows: Readonly<Record<string, T>> | undefined,
  model: string,
): T | undefined =>
  rows !== undefined && Object.hasOwn(rows, model) ? rows[model] : undefined;

const meanOf = (seen: KindCost | undefined): number | undefined =>
  seen === undefined || seen.runs === 0 ? undefined : seen.usd / seen.runs;

const sumCost = (
  a: KindCost | undefined,
  b: KindCost | undefined,
): KindCost => ({
  usd: (a?.usd ?? 0) + (b?.usd ?? 0),
  runs: (a?.runs ?? 0) + (b?.runs ?? 0),
});

const sumModelCost = (
  a: ModelCost | undefined,
  b: ModelCost | undefined,
): ModelCost => ({
  ...sumCost(a, b),
  ...((a?.passed !== undefined || b?.passed !== undefined) && {
    passed: (a?.passed ?? 0) + (b?.passed ?? 0),
  }),
  ...((a?.faulted !== undefined || b?.faulted !== undefined) && {
    faulted: (a?.faulted ?? 0) + (b?.faulted ?? 0),
  }),
});

/** The sum of a count older files lack: absent on both sides stays absent, else absent counts as 0. */
const sumCount = (
  a: number | undefined,
  b: number | undefined,
): number | undefined =>
  a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);

const sumPlannerModel = (
  a: PlannerModel | undefined,
  b: PlannerModel | undefined,
): PlannerModel => {
  const decided = sumCount(a?.decided, b?.decided);
  const leaves = sumCount(a?.leaves, b?.leaves);
  const faulted = sumCount(a?.faulted, b?.faulted);
  return {
    ...sumCost(a, b),
    ...(decided !== undefined && { decided }),
    ...(leaves !== undefined && { leaves }),
    ...(faulted !== undefined && { faulted }),
  };
};

const sumByModel = <T>(
  before: Readonly<Record<string, T>> | undefined,
  now: Readonly<Record<string, T>> | undefined,
  sum: (a: T | undefined, b: T | undefined) => T,
): Record<string, T> | undefined => {
  if (before === undefined && now === undefined) return undefined;
  const models = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(now ?? {}),
  ]);
  return Object.fromEntries(
    [...models].map((model) => [model, sum(before?.[model], now?.[model])]),
  );
};

const addByModel = (
  history: InventionCostHistory,
  run: InventionCostHistory,
): Pick<InventionCostHistory, "builder_by_model" | "planner_by_model"> => {
  const builder = sumByModel(
    history.builder_by_model,
    run.builder_by_model,
    sumModelCost,
  );
  const planner = sumByModel(
    history.planner_by_model,
    run.planner_by_model,
    sumPlannerModel,
  );
  return {
    ...(builder !== undefined && { builder_by_model: builder }),
    ...(planner !== undefined && { planner_by_model: planner }),
  };
};

/** The history with this run's per-kind and per-model spend added; the input is left as it was. */
export const addToHistory = (
  history: InventionCostHistory,
  run: InventionCostHistory,
): InventionCostHistory => ({
  planner: sumCost(history.planner, run.planner),
  builder: sumCost(history.builder, run.builder),
  ...addByModel(history, run),
});
