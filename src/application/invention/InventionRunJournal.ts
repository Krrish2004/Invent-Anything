import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  addToHistory,
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import {
  lastFailures,
  runRowsOf,
  type InventionRunEntries,
  type InventionRunRead,
  type InventionRunRow,
} from "../../domain/invention/inventionRunJournal.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { messageOf } from "./InventionRunStart.js";
import type { InventionLedgerStore } from "./InventionStorePorts.js";

const INVENT = "invent";

/** The journal members of the ledger store; `InventionLedgerStore` declares the same two. */
export interface RunJournalStore {
  /** Append rows to `.ia/runs.jsonl` in one write. */
  readonly appendRunRows?: (
    workspace: string,
    rows: readonly InventionRunRow[],
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read the run journal; unreadable lines are skipped. */
  readonly readRunRows?: (
    workspace: string,
    operation: string,
  ) => Promise<
    Result<
      {
        readonly rows: readonly InventionRunRow[];
        readonly skipped?: InventionRunRead["skipped"];
      },
      AnalysisError
    >
  >;
}

/** The service context, whose store may keep a run journal. */
export interface RunJournalContext extends InventionServiceContext {
  readonly store: InventionLedgerStore & RunJournalStore;
}

/** What a round record reads of an invent tally: its entries and the history read at the start. */
interface RoundTally {
  readonly planned: NonNullable<InventionRunEntries["planned"]>;
  readonly dispatched: NonNullable<InventionRunEntries["dispatched"]>;
  readonly history?: InventionCostHistory;
}

/** How many of a tally's entries the last cost checkpoint included. */
interface RoundMark {
  readonly planned: number;
  readonly dispatched: number;
}

/** True when no entry carries a spend, so the cost history has nothing to gain from them. */
export const spendsNothing = (entries: InventionRunEntries): boolean =>
  [...(entries.planned ?? []), ...(entries.dispatched ?? [])].every(
    (entry) => entry.spend === undefined,
  );

/**
 * Append one row per planned or dispatched entry to the run journal. Returns why the journal
 * could not be written; nothing when it was, when there were no entries, and for a store that
 * keeps no journal.
 */
export const journalEntries = async (
  context: RunJournalContext,
  scope: { readonly workspace: string; readonly operation: string },
  entries: InventionRunEntries,
  now: () => Date = () => new Date(),
): Promise<string | undefined> => {
  const { appendRunRows } = context.store;
  if (appendRunRows === undefined) return undefined;
  const rows = runRowsOf(scope.operation, now().toISOString(), entries);
  if (rows.length === 0) return undefined;
  const appended = await appendRunRows(scope.workspace, rows, scope.operation);
  return appended.ok
    ? undefined
    : `The run journal could not be written (${messageOf(appended.error)}). The project budget may undercount spend in ${scope.workspace}.`;
};

/** A shared failure stops further starts, while every already running peer still records its outcome. */
export const runJournal = (
  context: RunJournalContext,
  workspace: string,
  operation: string,
  issues = new Set<string>(),
) => ({
  issues,
  settle: async (entries: InventionRunEntries): Promise<void> => {
    const issue = await journalEntries(
      context,
      { workspace, operation },
      entries,
    );
    if (issue !== undefined) issues.add(issue);
  },
});

/** A malformed critic answer can still have cost money. */
export const journalCritic = async (
  context: RunJournalContext,
  scope: { readonly workspace: string; readonly operation: string },
  report: {
    readonly spend?: InventionSpend;
    readonly fields: { readonly completeness?: unknown };
    readonly limitations: readonly string[];
  },
  issues?: Set<string>,
): Promise<string[]> => {
  if (report.spend === undefined) return [];
  const accepted = report.fields.completeness !== undefined;
  const reason = report.limitations[0];
  const issue = await journalEntries(context, scope, {
    critic: {
      spend: report.spend,
      ok: accepted,
      ...(!accepted && reason !== undefined && { reason }),
    },
  });
  if (issue === undefined) return [];
  issues?.add(issue);
  return [issue];
};

/**
 * The reason of each open node whose last journaled build failed, to pass to `planInWorkspace` as
 * `previous`: a planner that decides such a node again is told why, as `ia invent` tells it.
 * Only a node that exists without a decision when the call starts is kept: that node was reopened
 * after its build failed. A node the plan call itself creates may take the id of a node that
 * failed and was removed, and must not be told of a failure that is not its own. Empty without a
 * journal, and when the journal or the ledger cannot be read: the reasons are advice, not a stop.
 */
export const journaledFailures = async (
  context: RunJournalContext,
  workspace: string,
  operation: string,
): Promise<ReadonlyMap<string, string>> => {
  const none = new Map<string, string>();
  const read = await context.store.readRunRows?.(workspace, operation);
  if (read?.ok !== true) return none;
  const failures = lastFailures(read.value.rows);
  if (failures.size === 0) return none;
  const ledger = await context.store.read(workspace, operation);
  if (!ledger.ok || ledger.value === null) return none;
  const { nodes } = ledger.value;
  return new Map(
    [...failures].filter(
      ([id]) => Object.hasOwn(nodes, id) && nodes[id]?.decision === null,
    ),
  );
};

const kindCost = (entries: readonly { readonly spend?: InventionSpend }[]) => {
  const { usd, runs } = addSpend(...entries.map((entry) => entry.spend));
  return { usd, runs };
};

/** Write the history read at the start plus this run's dollars and runs per kind, when it spent anything. */
const checkpointCosts = async (
  context: RunJournalContext,
  workspace: string,
  tally: RoundTally,
): Promise<void> => {
  const { writeCostHistory } = context.store;
  if (writeCostHistory === undefined || spendsNothing(tally)) return;
  const soFar = addToHistory(tally.history ?? EMPTY_COST_HISTORY, {
    planner: kindCost(tally.planned),
    builder: kindCost(tally.dispatched),
  });
  await writeCostHistory(workspace, soFar, INVENT);
};

/**
 * Entries are journaled when they settle. Only checkpoint cost history here, once per round.
 * The checkpoint holds this run's dollars and runs per
 * kind. The per-model records stay as they were read: routing reads them, so writing them while
 * the run goes on would move its routing and the `small_loc_used` it reports; `saveCosts` writes
 * them at the end. Returns the mark to pass as `since` next time. It never fails the run:
 * `finishInvent` saves the costs again and reports a history that cannot be written.
 */
export const recordRound = async (
  context: RunJournalContext,
  workspace: string,
  tally: RoundTally,
  since: RoundMark,
): Promise<RoundMark> => {
  const next = {
    planned: tally.planned.length,
    dispatched: tally.dispatched.length,
  };
  if (next.planned === since.planned && next.dispatched === since.dispatched)
    return next;
  await checkpointCosts(context, workspace, tally);
  return next;
};
