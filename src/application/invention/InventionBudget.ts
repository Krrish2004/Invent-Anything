import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  budgetSpend,
  budgetVerdict,
  sumBudgetSpend,
  type BudgetSpend,
  type BudgetVerdict,
  type InventionBudget,
} from "../../domain/invention/inventionBudget.js";
import { nestedInventions } from "../../domain/invention/inventionNested.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  runsWithinBudget,
  type InventionSpend,
  type RunBudget,
} from "../../domain/invention/inventionSpend.js";
import { err, ok, type Result } from "../../domain/result.js";
import { rowsOf, subtreeOf, type BudgetWalk } from "./InventionBudgetTree.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { messageOf } from "./InventionRunStart.js";

const INVENT = "invent";

/** What a caller does about a spent budget: raise the limit or wait, then the same call. */
const REMEDY =
  "Raise the limit in .ia/budget.json, or wait until the 24 hour window has moved on, then repeat the same call.";

/** The refusal of `operation`, in the form every invention workflow refuses with. */
const refuseAs = (operation: string, reason: string) =>
  err<AnalysisError>(
    new AnalysisInputError(operation, {
      userMessage: reason,
      remediationAction: REMEDY,
      conformsToInputContract: true,
    }),
  );

/** The service context, whose store may hold the project budget and the run journal. */
export type BudgetContext = InventionServiceContext;

/**
 * What the budget of one workspace adds up to: the file, the spend of its tree of run journals, the
 * verdict on that spend, the spend of the whole subtree of each nested leaf of the root ledger, and
 * the folders whose journals or ledgers could not be read.
 */
export interface ProjectBudget {
  readonly budget: InventionBudget;
  readonly spend: BudgetSpend;
  readonly verdict: BudgetVerdict;
  readonly folders: ReadonlyMap<string, BudgetSpend>;
  readonly unread: readonly string[];
}

/**
 * The project budget of one workspace and what its tree of run journals has spent. Null when the
 * store has no budget port or the workspace holds no budget file; the refusal of a budget file that
 * cannot be used is passed on, for a broken budget must stop paid work, not be passed over. The
 * spend is the rows of the workspace's journal plus, for every nested leaf of its ledger, the rows
 * of the leaf's folder and of the nested folders below it, down to NESTED_MAX_DEPTH levels.
 */
export const projectBudget = async (
  context: BudgetContext,
  workspace: string,
  operation: string,
  now: () => Date = () => new Date(),
): Promise<Result<ProjectBudget | null, AnalysisError>> => {
  const { readBudget } = context.store;
  if (readBudget === undefined) return ok(null);
  const file = await readBudget(workspace, operation);
  if (!file.ok) return file;
  if (file.value === null) return ok(null);
  const walk: BudgetWalk = {
    context,
    operation,
    at: now(),
    counted: new Map(),
    unread: new Set(),
  };
  const parts: BudgetSpend[] = [];
  const folders = new Map<string, BudgetSpend>();
  const root = await rowsOf(walk, workspace, ".");
  if (root !== undefined) parts.push(budgetSpend(root, walk.at));
  const ledger = await context.store.read(workspace, operation);
  if (!ledger.ok) walk.unread.add(".");
  else if (ledger.value !== null) {
    for (const leaf of nestedInventions(ledger.value)) {
      const sub = await subtreeOf(walk, {
        parent: workspace,
        leaf,
        written: leaf.path,
        level: 1,
      });
      if (sub === undefined) continue;
      folders.set(leaf.path, sub.spend);
      if (sub.counted) parts.push(sub.spend);
    }
  }
  const spend = sumBudgetSpend(parts);
  return ok({
    budget: file.value,
    spend,
    verdict: budgetVerdict(file.value, spend),
    folders,
    unread: [...walk.unread],
  });
};

/** A call spends against one starting balance. Its new journal rows are visible to the next call. */
export interface WorkBudget extends RunBudget {
  readonly projectLeft?: number | null;
  readonly journalIssues?: Set<string>;
  readonly onProjectStop?: (notes: string[]) => void;
}

export const workBudget = async (
  context: BudgetContext,
  request: { readonly workspace: string; readonly apply?: boolean },
  operation: string,
  limits: WorkBudget = {},
): Promise<Result<WorkBudget, AnalysisError>> => {
  if (request.apply === false) return ok({});
  let left = limits.projectLeft;
  if (left === undefined) {
    const read = await projectBudget(context, request.workspace, operation);
    if (!read.ok) return read;
    left = read.value?.verdict.left_usd ?? null;
  }
  if (left === null || left > (limits.budgetUsd ?? Infinity)) return ok(limits);
  return ok({ ...limits, budgetUsd: left, projectLeft: left });
};

/** Avoid launching a full parallel batch against an unknown price. */
export const affordableRuns = (
  spent: InventionSpend,
  running: number,
  limits: WorkBudget,
): number => {
  const count = runsWithinBudget(spent, running, limits);
  return limits.budgetUsd !== undefined && !Number.isFinite(count)
    ? Math.max(0, 1 - running)
    : count;
};

export const projectStop = (limits: WorkBudget): string[] => {
  if (limits.projectLeft == null || limits.projectLeft !== limits.budgetUsd)
    return [];
  const notes = [
    `The remaining project budget in .ia/budget.json ($${limits.projectLeft.toFixed(2)} at the start of this call) did not cover another run.`,
  ];
  limits.onProjectStop?.(notes);
  return notes;
};

/** Give maintenance and its retries the smaller of the call cap and the project balance. */
export const builderAllowance = async <
  T extends { readonly workspace: string; readonly max_usd?: number },
>(
  context: BudgetContext,
  request: T,
  operation: string,
) => {
  const limits = await workBudget(context, request, operation, {
    ...(request.max_usd !== undefined && { budgetUsd: request.max_usd }),
  });
  if (!limits.ok) return limits;
  const max_usd = limits.value.budgetUsd;
  return ok({
    request: max_usd === undefined ? request : { ...request, max_usd },
    notes: (stopped: string) =>
      stopped === "budget" ? projectStop(limits.value) : [],
  });
};

/**
 * Run a paid call behind the project budget. A call that starts nothing (a preview) runs as asked,
 * and so does a workspace with no budget. A budget file that cannot be read gives that refusal; a
 * budget that is reached refuses before the call starts. Otherwise the call runs, and the folders
 * that could not be read add one line to the limitations of an ok result.
 */
export const whenBudgetAllows = async (
  context: BudgetContext,
  call: {
    readonly workspace: string;
    readonly operation: string;
    readonly starts: boolean;
  },
  run: () => Promise<Result<InventionResult, AnalysisError>>,
): Promise<Result<InventionResult, AnalysisError>> => {
  if (!call.starts) return run();
  const budget = await projectBudget(context, call.workspace, call.operation);
  if (!budget.ok) return budget;
  if (budget.value === null) return run();
  const { verdict, unread } = budget.value;
  if (verdict.reached && verdict.reason !== undefined)
    return refuseAs(call.operation, verdict.reason);
  const result = await run();
  if (!result.ok || unread.length === 0) return result;
  const line = `The project budget could not count ${unread.join(", ")}: their run journals or ledgers could not be read.`;
  return ok({
    ...result.value,
    limitations: [...(result.value.limitations ?? []), line],
  });
};

/**
 * For `ia invent`, before a round: true when the project budget is reached or its file cannot be
 * read. The reason is added to `tally.notStarted`, which ends the run cleanly with its result, its
 * costs and this line in the limitations; a later run continues. False for a workspace with no
 * budget; a folder that could not be read does not stop the run, for it counts as nothing spent.
 */
export const budgetStops = async (
  context: BudgetContext,
  workspace: string,
  tally: { notStarted?: string[]; projectLeft?: number | null },
): Promise<boolean> => {
  const budget = await projectBudget(context, workspace, INVENT);
  if (budget.ok) {
    tally.projectLeft = budget.value?.verdict.left_usd ?? null;
    if (budget.value === null) return false;
    const { verdict } = budget.value;
    if (!verdict.reached || verdict.reason === undefined) return false;
    tally.notStarted = [
      ...(tally.notStarted ?? []),
      `${verdict.reason} IA stopped before starting more work.`,
    ];
    return true;
  }
  tally.notStarted = [
    ...(tally.notStarted ?? []),
    `${messageOf(budget.error)} IA stopped before starting more work.`,
  ];
  return true;
};
