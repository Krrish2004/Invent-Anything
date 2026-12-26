import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventInput } from "../../domain/invention/inventionInventRequests.js";
import { ok, type Result } from "../../domain/result.js";
import type { WorkBudget } from "./InventionBudget.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import { nextBuilderModel } from "./InventionInventEstimate.js";
import { nestedRound, type NestedRoundRun } from "./InventionInventNested.js";
import { replanFailed } from "./InventionInventReplanRound.js";
import { buildGlue } from "./InventionInventSetup.js";
import { recordRepair } from "./InventionInventSpend.js";
import { stopped, workStops } from "./InventionInventStops.js";
import { sweepSuperseded } from "./InventionInventSweep.js";
import {
  budgetReached,
  remainingBudget,
  recordDispatched,
  recordPlanned,
  type Tally,
} from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { nextPlannerModel } from "./InventionPlannerEstimate.js";
import { planInWorkspace } from "./InventionPlanWorkflow.js";
import { progressFor } from "./InventionProgress.js";

const OPERATION = "invent";
const DISPATCH_LIMIT = 50;
const MAX_DISPATCH_CALLS = 100;

/** Reuse the project balance checked immediately before each plan or dispatch. */
const roundBudget = (
  tally: Tally,
  kind: "planner" | "builder",
  model?: string,
): WorkBudget => ({
  ...remainingBudget(tally, kind, model),
  ...(tally.projectLeft !== undefined && { projectLeft: tally.projectLeft }),
  ...(tally.journalIssues !== undefined && {
    journalIssues: tally.journalIssues,
  }),
  onProjectStop: (notes) => {
    tally.notStarted = [...(tally.notStarted ?? []), ...notes];
  },
});

/** Plan every open node within the remaining node budget; returns nodes decided. */
const planRound = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: Tally,
  signal?: AbortSignal,
): Promise<Result<number, AnalysisError>> => {
  const counted = () =>
    tally.planned.filter((entry) => entry.stalled === undefined).length;
  const budget = request.max_nodes - counted();
  if (budget <= 0 || budgetReached(tally)) return ok(0);
  // With a budget, a planner run is priced at the planner's own model, as a builder run is.
  const model =
    tally.maxUsd === undefined && tally.projectLeft == null
      ? undefined
      : await nextPlannerModel(context, request.workspace);
  if (model !== undefined) tally.plannerModel = model;
  const result = await planInWorkspace(
    context,
    {
      workspace: request.workspace,
      apply: true,
      max_nodes: budget,
      ...(request.nested === true && { nested: true }),
    },
    signal,
    {
      previous: tally.replans.previous,
      ...roundBudget(tally, "planner", model),
    },
  );
  if (!result.ok) return result;
  const used = result.value.small_depth_used;
  if (used !== undefined) tally.smallDepth = used;
  const decided = recordPlanned(tally, result.value.planned ?? []);
  await sweepSuperseded(context, request.workspace, tally.replans);
  progressFor(context, OPERATION)("planning", counted(), request.max_nodes);
  return ok(decided);
};

/**
 * Dispatch until nothing is claimable or a call builds nothing; returns nodes built. A split whose
 * glue build failed runs its test once in the round: the next round, which may have replanned a
 * part of it, starts with no split set aside.
 */
const buildRound = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: Tally,
  signal?: AbortSignal,
): Promise<Result<number, AnalysisError>> => {
  let built = 0;
  // The splits whose glue build failed in this round: a later call of the round leaves them alone.
  const skipGlue = new Set<string>();
  for (let call = 0; call < MAX_DISPATCH_CALLS; call += 1) {
    if (budgetReached(tally)) break;
    if (await workStops(context, request.workspace, tally, signal)) break;
    const model =
      tally.maxUsd === undefined && tally.projectLeft == null
        ? undefined
        : await nextBuilderModel(context, request.workspace);
    const result = await dispatchInWorkspace(
      context,
      {
        workspace: request.workspace,
        apply: true,
        limit: DISPATCH_LIMIT,
        ...(request.repair === true && { repair: true }),
      },
      signal,
      {
        ...roundBudget(tally, "builder", model),
        skipGlue,
        onHeld: (claims) => {
          tally.held = claims;
        },
      },
    );
    if (!result.ok) return result;
    const rows = result.value.dispatched ?? [];
    const passed = recordDispatched(tally, rows);
    if (result.value.repair !== undefined)
      recordRepair(tally, result.value.repair);
    for (const row of rows)
      if (row.glue === true && !row.passed) skipGlue.add(row.node_id);
    built += passed;
    progressFor(context, OPERATION)(
      "building",
      built,
      built + result.value.ready_to_build.length,
    );
    if (passed === 0 || tally.notStarted !== undefined) break;
  }
  return ok(built);
};

/** Pin nested children before dispatching dependants. Never hold a parent lock across a child run. */
export const runRound = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: Tally,
  at: { readonly last: boolean; readonly nested: NestedRoundRun },
): Promise<Result<number, AnalysisError>> => {
  const { signal } = at.nested;
  const halted = () => stopped(context, request.workspace, tally, signal);
  const decided = at.nested.resume
    ? ok(0)
    : await planRound(context, request, tally, signal);
  if (!decided.ok) return decided;
  if (await halted()) return ok(decided.value);
  const nested = await nestedRound(context, request, tally, at.nested);
  if (!nested.ok) return nested;
  const moved = decided.value + nested.value;
  // A failed child reverify can leave the old parent pin in place. Resume
  // the child before starting any work against that pin.
  if (
    at.nested.resume &&
    (moved === 0 ||
      at.nested.resume.work.some((leaf) => tally.refusals.has(leaf.node_id)))
  )
    return ok(moved);
  if (tally.notStarted !== undefined || tally.cancelled) return ok(moved);
  const since = tally.dispatched.length;
  const built = await buildRound(context, request, tally, signal);
  if (!built.ok) return built;
  if (await halted()) return ok(moved + built.value);
  // Dispatch builds the ready splits itself; a second pass would build each of them twice.
  const gluedByDispatch = tally.dispatched
    .slice(since)
    .some((entry) => entry.glue === true);
  const glued = gluedByDispatch
    ? ok(0)
    : await buildGlue(context, request.workspace, signal);
  if (!glued.ok) return glued;
  // Reopening in the last round would discard a decision no round can replan.
  const reopened =
    at.last || budgetReached(tally)
      ? ok(0)
      : await replanFailed(context, request.workspace, tally, since);
  if (!reopened.ok) return reopened;
  return ok(moved + built.value + glued.value + reopened.value);
};
