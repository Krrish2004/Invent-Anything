import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventInput } from "../../domain/invention/inventionInventRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { nestedChildRequest } from "../../domain/invention/inventionNestedRequest.js";
import type { NestedRun } from "../../domain/invention/inventionNestedRuns.js";
import { nestedPathProblem } from "../../domain/invention/inventionNestedSource.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { err, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  nestedChildFolder,
  nestedLedgerIn,
} from "./InventionNestedChildFolder.js";
import {
  nestedChildRow,
  nestedChildState,
  nestedNotStarted,
  nestedRefusal,
} from "./InventionNestedChildRow.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import { messageOf } from "./InventionRunStart.js";
import { parseInventionRequest } from "./InventionServiceSupport.js";

const OPERATION = "invent";
/** The most nodes one reverify request may rebuild: a complete child gets one reverify in a call of the parent. */
const REVERIFY_LIMIT = 500;

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

/** The invent workflow as a nested run calls it. It is passed in: importing it here would be an import cycle. */
export type NestedInvent = (
  context: InventionServiceContext,
  request: InventInput,
  signal?: AbortSignal,
  depth?: number,
) => Outcome;

/** Rebuilds what changed in a nested invention whose ledger already says complete. */
export type NestedReverify = (
  context: InventionServiceContext,
  workspace: string,
  signal?: AbortSignal,
) => Outcome;

/** What a parent's invent run hands to the runs of its nested inventions. */
export interface NestedRunScope {
  readonly invent: NestedInvent;
  /** The level of the parent's own run: 0 for the run the caller started. */
  readonly depth: number;
  readonly signal?: AbortSignal;
  /** Used in place of the reverify workflow when given. */
  readonly reverify?: NestedReverify;
}

/** One nested leaf of a parent's run, and what its child may spend. */
interface NestedTarget {
  readonly request: InventInput;
  readonly ledger: InventionLedger;
  readonly leaf: NestedLeaf;
  readonly budgetUsd?: number;
}

/** The event with the folder in its operation: `invent` becomes `invent@mm`, and `invent@fs`, sent by a run inside that folder, `invent@mm/fs`. */
const atFolder = (
  event: InventionProgressEvent,
  path: string,
): InventionProgressEvent => {
  const { operation } = event;
  const at = operation.indexOf("@");
  const inside =
    at < 0
      ? `${operation}@${path}`
      : `${operation.slice(0, at)}@${path}/${operation.slice(at + 1)}`;
  return { ...event, operation: inside };
};

/** The context of a nested run: the same store, probe and queue, and progress events that name the folder. */
const childContextOf = (
  context: InventionServiceContext,
  path: string,
): InventionServiceContext => {
  const { store, probe, queue, progress } = context;
  return {
    store,
    probe,
    queue,
    ...(progress !== undefined && {
      progress: (event: InventionProgressEvent) =>
        progress(atFolder(event, path)),
    }),
  };
};

/**
 * The reverify workflow on the child's folder. A node that fails does not stop the others, and the
 * call rebuilds as many nodes as one request may: the request's own default would stop after 50.
 */
const reverifyChild: NestedReverify = async (context, workspace, signal) => {
  const parsed = parseInventionRequest(
    reverifyInventionInputSchema,
    { workspace, keep_going: true, limit: REVERIFY_LIMIT },
    OPERATION,
  );
  if (!parsed.ok) return parsed;
  return reverifyInWorkspace(context, parsed.value, signal);
};

/** The invent request for the child: the parent's leaf, the parent's config and what is left of the budget. */
const childRequestOf = async (
  context: InventionServiceContext,
  target: NestedTarget,
  child: string,
): Promise<Result<InventInput, string>> => {
  const { request, ledger, leaf, budgetUsd } = target;
  const node = ledger.nodes[leaf.node_id];
  const decision = node?.decision;
  if (node === undefined || decision?.kind !== "buildable")
    return err(`Node ${leaf.node_id} holds no nested invention.`);
  const { workspace } = request;
  const config = await context.store.readConfig?.(workspace, OPERATION);
  if (config !== undefined && !config.ok) return err(messageOf(config.error));
  return nestedChildRequest({
    part: {
      title: node.title,
      goal: node.goal,
      interface: decision.interface,
      path: leaf.path,
      ...(leaf.runner !== undefined && { runner: leaf.runner }),
    },
    workspace: child,
    request,
    ...(config !== undefined && { config: config.value }),
    ...(budgetUsd !== undefined && { budgetUsd }),
  });
};

/**
 * Work on one nested leaf: make its folder, then invent the child there one level down, or
 * reverify it when its ledger already says complete (invent runs no round on a complete ledger).
 * Every call on the child names it by the one folder string, never by the parent's workspace.
 * Nothing here is an error of the parent's run: a refusal or a failed run is the `reason` of the
 * row. `notStarted` is set when the child's planner or builder could not start. The child keeps
 * its state in its own ledger, so a rerun resumes it. A reverify that leaves the child unfinished
 * by its ledger counts as a move of the row, so the next round invents the child and can repair it.
 */
export const buildNestedChild = async (
  context: InventionServiceContext,
  target: NestedTarget,
  run: NestedRunScope,
): Promise<{ readonly row: NestedRun; readonly notStarted?: string }> => {
  const { request, leaf } = target;
  const refused = (why: string) => ({ row: nestedRefusal(leaf, why) });
  const problem = nestedPathProblem(leaf.path);
  if (problem !== undefined) return refused(problem);
  const { workspace } = request;
  const folder = await nestedChildFolder(context, workspace, leaf.path, true);
  if (!folder.ok) return refused(messageOf(folder.error));
  const child = folder.value;
  if (child === null)
    return refused(`The folder ${leaf.path} could not be made.`);
  const loaded = await nestedLedgerIn(context, child);
  if (!loaded.ok) return refused(messageOf(loaded.error));
  const before = nestedChildState(loaded.value);
  const scope = childContextOf(context, leaf.path);
  const made =
    before.phase === "complete"
      ? undefined
      : await childRequestOf(context, target, child);
  if (made !== undefined && !made.ok) return refused(made.error);
  const result =
    made === undefined
      ? await (run.reverify ?? reverifyChild)(scope, child, run.signal)
      : await run.invent(scope, made.value, run.signal, run.depth + 1);
  const reread = await nestedLedgerIn(context, child);
  const after = reread.ok ? nestedChildState(reread.value) : before;
  const notStarted = result.ok
    ? nestedNotStarted(leaf, result.value)
    : undefined;
  return {
    row: nestedChildRow(leaf, { before, after, result }),
    ...(notStarted !== undefined && { notStarted }),
  };
};
