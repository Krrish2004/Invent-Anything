import {
  addToHistory,
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { plannerModelCosts } from "./InventionPlannerRecord.js";
import { modelPasses } from "./InventionPassTally.js";
import { messageOf } from "./InventionRunStart.js";
import type { Tally } from "./InventionInventTally.js";

const OPERATION = "invent";

/** What the history file held for this workspace; a failed read counts as a problem, never a stop. */
export const loadCosts = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<Pick<Tally, "history" | "historyProblem">> => {
  const { readCostHistory } = context.store;
  if (readCostHistory === undefined) return {};
  const read = await readCostHistory(workspace, OPERATION);
  if (!read.ok)
    return {
      historyProblem: `The cost history could not be read (${messageOf(read.error)}), so IA estimates without it.`,
    };
  return {
    history: read.value.history,
    ...(read.value.problem !== undefined && {
      historyProblem: read.value.problem,
    }),
  };
};

/** This run's builder runs and dollars per model, from the entries' `spend_by_model`; nothing without any. */
const modelCosts = (
  dispatched: Tally["dispatched"],
): InventionCostHistory["builder_by_model"] => {
  const per = new Map<string, InventionSpend[]>();
  for (const entry of dispatched)
    for (const [model, spend] of Object.entries(entry.spend_by_model ?? {}))
      per.set(model, [...(per.get(model) ?? []), spend]);
  if (per.size === 0) return undefined;
  const passes = modelPasses(dispatched);
  return Object.fromEntries(
    [...per].map(([model, spends]) => {
      const { usd, runs } = addSpend(...spends);
      const seen = passes.get(model);
      return [
        model,
        {
          usd,
          runs,
          ...(seen !== undefined && { passed: seen.passed }),
          ...(seen?.faulted !== undefined && { faulted: seen.faulted }),
        },
      ];
    }),
  );
};

/** This run's runs and dollars per kind. */
const runCosts = (tally: Tally): InventionCostHistory => {
  const kind = (entries: Tally["planned"] | Tally["dispatched"]) => {
    const { usd, runs } = addSpend(...entries.map((entry) => entry.spend));
    return { usd, runs };
  };
  const byModel = modelCosts(tally.dispatched);
  const plannerByModel = plannerModelCosts(
    tally.planned,
    tally.dispatched,
    tally.plannedAt,
  );
  return {
    planner: kind(tally.planned),
    builder: kind(tally.dispatched),
    ...(byModel !== undefined && { builder_by_model: byModel }),
    ...(plannerByModel !== undefined && { planner_by_model: plannerByModel }),
  };
};

/** Adds this run's spend to the history file; returns the limitations about the history, if any. */
export const saveCosts = async (
  context: InventionServiceContext,
  workspace: string,
  tally: Tally,
): Promise<string[]> => {
  const notes =
    tally.historyProblem === undefined ? [] : [tally.historyProblem];
  const { writeCostHistory } = context.store;
  if (writeCostHistory === undefined) return notes;
  const written = await writeCostHistory(
    workspace,
    addToHistory(tally.history ?? EMPTY_COST_HISTORY, runCosts(tally)),
    OPERATION,
  );
  return written.ok
    ? notes
    : [
        ...notes,
        `The cost history could not be written (${messageOf(written.error)}).`,
      ];
};
