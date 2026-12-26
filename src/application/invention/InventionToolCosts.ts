import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  addToHistory,
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  plannerFaults,
  type InventionRunEntries,
} from "../../domain/invention/inventionRunJournal.js";
import { ok, type Result } from "../../domain/result.js";
import { loadCosts, saveCosts } from "./InventionInventCosts.js";
import type { Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  journalEntries,
  spendsNothing,
  type RunJournalContext,
} from "./InventionRunJournal.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

type Outcome = Result<InventionResult, AnalysisError>;
/** Decision faults per planner model. */
type Faults = ReadonlyMap<string, number>;

/** The plan or dispatch tool call a record belongs to. */
interface ToolCall {
  readonly operation: string;
  readonly workspace: string;
  readonly apply: boolean;
}

/** One cost update per workspace at a time, so two tool calls that end together are both counted. */
const updates = new WorkspaceQueue();

/** The history with each model's decision faults added to its planner totals. */
const withFaults = (
  history: InventionCostHistory,
  faults: Faults,
): InventionCostHistory =>
  addToHistory(history, {
    ...EMPTY_COST_HISTORY,
    planner_by_model: Object.fromEntries(
      [...faults].map(([model, faulted]) => [
        model,
        { usd: 0, runs: 0, faulted },
      ]),
    ),
  });

/**
 * Add the spend of one tool call's entries to `.ia/costs.json` the way `ia invent` adds a run's:
 * the history is read, the entries are added per kind and per model, and the file is rewritten.
 * `faults` are the decision faults the call found, per planner model: `saveCosts` charges a fault
 * to the model that decided the leaf in the same tally, and a dispatch call's tally has no planned
 * entries, so the caller reads the deciding models from the run journal. Entries without spend and
 * no faults add nothing, so nothing is read or written for them. Returns what `saveCosts` returns:
 * the limitations about the history, if any.
 */
export const addToolCosts = async (
  context: InventionServiceContext,
  workspace: string,
  entries: InventionRunEntries,
  faults: Faults = new Map(),
): Promise<string[]> => {
  if (spendsNothing(entries) && faults.size === 0) return [];
  return updates.run(workspace, async () => {
    const loaded = await loadCosts(context, workspace);
    const history = loaded.history ?? EMPTY_COST_HISTORY;
    // `saveCosts` reads a tally's entries and history only; the rest is empty.
    const tally: Tally = {
      planned: [...(entries.planned ?? [])],
      dispatched: [...(entries.dispatched ?? [])],
      refusals: new Map(),
      replans: { previous: new Map(), counts: new Map() },
      cancelled: false,
      ...loaded,
      ...(faults.size > 0 && { history: withFaults(history, faults) }),
    };
    return saveCosts(context, workspace, tally);
  });
};

/**
 * The decision faults among a call's dispatched entries, per planner model, by the run journal
 * (see `plannerFaults`). The journal is read only when an entry has a decision fault. None for a
 * store that keeps no journal and when the journal cannot be read: the count is a statistic.
 */
const journaledFaults = async (
  context: RunJournalContext,
  call: ToolCall,
  dispatched: NonNullable<InventionRunEntries["dispatched"]>,
): Promise<Faults> => {
  const none = new Map<string, number>();
  if (!dispatched.some((entry) => entry.decision_fault === true)) return none;
  const { workspace, operation } = call;
  const read = await context.store.readRunRows?.(workspace, operation);
  return read?.ok === true ? plannerFaults(read.value.rows, dispatched) : none;
};

/** Repair and strengthening settle one builder at a time, before later ledger reads or surveys. */
export const recordBuilderWork = async (
  context: RunJournalContext,
  call: Pick<ToolCall, "workspace" | "operation">,
  entry: NonNullable<InventionRunEntries["dispatched"]>[number],
  issues?: Set<string>,
): Promise<string[]> => {
  const entries = { dispatched: [entry] };
  const issue = await journalEntries(context, call, entries);
  if (issue !== undefined) issues?.add(issue);
  const notes = await addToolCosts(context, call.workspace, entries);
  return issue === undefined ? notes : [issue, ...notes];
};

/**
 * The workflows already journaled their entries. Add their spend to the cost history,
 * as `ia invent` does for its own rounds, with the decision faults of a dispatch call charged to
 * the planner models that decided the leaves. A plan result holds no dispatched entries and a
 * dispatch result no planned ones, so no fault is charged twice. A preview and a failed call
 * record nothing. It never fails the call: a record that could not be kept adds a line to the
 * result's `limitations`.
 */
export const recordToolRun = async (
  context: RunJournalContext,
  call: ToolCall,
  result: Outcome,
): Promise<Outcome> => {
  if (!call.apply || !result.ok) return result;
  const { planned, dispatched, limitations = [] } = result.value;
  const entries = { planned, dispatched };
  const faults = await journaledFaults(context, call, dispatched ?? []);
  const notes = await addToolCosts(context, call.workspace, entries, faults);
  return notes.length === 0
    ? result
    : ok({ ...result.value, limitations: [...limitations, ...notes] });
};
