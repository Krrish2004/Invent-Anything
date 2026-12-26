import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { panelSettings } from "../../domain/invention/inventionPlanPanel.js";
import type { PlanInventionInput } from "../../domain/invention/inventionPlanRequests.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { INVENTION_STOPPED } from "../../domain/invention/inventionRunOwners.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import { preOrder } from "../../domain/invention/inventionTreeShape.js";
import { err, ok, type Result } from "../../domain/result.js";
import { recoverAtEntry } from "./InventionActiveRunsEntry.js";
import {
  affordableRuns,
  projectStop,
  workBudget,
  type WorkBudget,
} from "./InventionBudget.js";
import { runJournal } from "./InventionRunJournal.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  apply,
  briefOf,
  planNode,
  type PlannedNode,
  type PlanSite,
} from "./InventionPlanNode.js";
import { panelPlanner } from "./InventionPlanPanel.js";
import { planSiteOf } from "./InventionPlanSite.js";
import { finishedPlan, previewPlan } from "./InventionPlanResult.js";
import { referenceLimitationsOf } from "./InventionReferences.js";
import { widthGate } from "./InventionResourceGate.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "plan_invention";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

const refuse = (userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

/** Nodes that need knowledge or a decision, in pre-order, limited to `only`. */
const open = (
  ledger: InventionLedger,
  only: readonly string[] | undefined,
  tried: ReadonlySet<string>,
): string[] => {
  const statuses = inventionStatuses(ledger);
  return preOrder(ledger.nodes).filter((id) => {
    const status = statuses.get(id);
    // Isolated planners cannot authenticate replacement knowledge for a decided node.
    if (
      ledger.architecture_first === true &&
      ledger.nodes[id]?.decision != null
    )
      return false;
    return (
      (status === "needs_knowledge" || status === "needs_decision") &&
      !tried.has(id) &&
      (only === undefined || only.includes(id))
    );
  });
};

/** Why reopened nodes' last decisions failed, the dollars this call may still spend, and one run's estimated cost. */
export interface PlanExtras extends WorkBudget {
  readonly previous?: ReadonlyMap<string, string>;
}

/** One progress event for a node the planner finished: planned, or refused. */
const reportPlanned = (
  context: InventionServiceContext,
  outcome: PlannedNode,
  counts: { readonly done: number; readonly total: number },
): void => {
  context.progress?.(
    progressEvent(OPERATION, outcome.decided === null ? "refused" : "planned", {
      ...counts,
      node_id: outcome.node_id,
    }),
  );
};

const haltedByRun = (planned: readonly PlannedNode[]): boolean =>
  planned.some((row) => row.not_started === true || row.stalled !== undefined);

/** Keep a planner in flight until its settlement is recorded, even on a later read failure. */
const planWorkers = (
  context: InventionServiceContext,
  request: PlanInventionInput,
  site: PlanSite,
  extras: PlanExtras & { readonly signal: AbortSignal | undefined },
) => {
  const journal = runJournal(
    context,
    request.workspace,
    OPERATION,
    extras.journalIssues,
  );
  const plan = panelPlanner(panelSettings(site.planner.panel, request.panel), {
    planNode,
    briefOf,
    apply,
  });
  const planned: PlannedNode[] = [];
  const tried = new Set<string>();
  const running = new Map<string, Promise<string>>();
  const settle = async (): Promise<void> => {
    const nodeId = await Promise.race(running.values());
    running.delete(nodeId);
  };
  const start = (ledger: InventionLedger, nodeId: string, pending: number) => {
    tried.add(nodeId);
    const why = extras.previous?.get(nodeId);
    const work = plan(
      context,
      site,
      {
        ledger,
        nodeId,
        ...(why !== undefined && { previous: why }),
      },
      extras.signal,
    ).then(async (outcome) => {
      planned.push(outcome);
      await journal.settle({ planned: [outcome] });
      reportPlanned(context, outcome, {
        done: planned.length,
        total: Math.min(
          request.max_nodes,
          planned.length + running.size - 1 + pending,
        ),
      });
      return nodeId;
    });
    running.set(nodeId, work);
  };
  const halted = () => haltedByRun(planned) || journal.issues.size > 0;
  return {
    planned,
    tried,
    running,
    start,
    settle,
    halted,
    issues: journal.issues,
  };
};

const preparePlan = async (
  context: InventionServiceContext,
  request: PlanInventionInput,
  extras: PlanExtras,
) => {
  const { store } = context;
  const { workspace } = request;
  const config = await store.readConfig?.(workspace, OPERATION);
  if (config !== undefined && !config.ok) return config;
  const planner = config?.value.planner;
  if (planner === undefined || config === undefined)
    return refuse("Declare planner in .ia/config.json to plan the tree.");
  if (store.writeBrief === undefined)
    return refuse("This store cannot write briefs.");
  const made = await planSiteOf(context, request, config.value);
  if (!made.ok) return made;
  if (request.apply) await recoverAtEntry(context, workspace, OPERATION);
  const limits = await workBudget(context, request, OPERATION, extras);
  if (!limits.ok) return limits;
  return ok({ ...made.value, limits: limits.value });
};

/** Admit one estimate per node. Retries and panels can spend more on that node. */
export const planInWorkspace = async (
  context: InventionServiceContext,
  request: PlanInventionInput,
  signal?: AbortSignal,
  extras: PlanExtras = {},
): Outcome => {
  const { store } = context;
  const { workspace } = request;
  const readyPlan = await preparePlan(context, request, extras);
  if (!readyPlan.ok) return readyPlan;
  const { site, depthUsed, limits } = readyPlan.value;
  const { planned, tried, running, start, settle, halted, issues } =
    planWorkers(context, request, site, { ...extras, signal });
  const concurrency = site.planner.concurrency ?? 1;
  const gate = widthGate(context.probe, "planners");
  let stopped = false;
  const references = (ledger: InventionLedger) =>
    referenceLimitationsOf(context, workspace, ledger, OPERATION);
  for (;;) {
    const loaded = await loadInventionLedger(store, workspace, OPERATION);
    if (!loaded.ok) {
      await Promise.allSettled(running.values());
      return loaded;
    }
    const ledger = loaded.value;
    const waiting = open(ledger, request.node_ids, tried);
    if (!request.apply)
      return ok({
        ...previewPlan(
          ledger,
          waiting.slice(0, request.max_nodes),
          site.command,
        ),
        ...depthUsed,
        ...(await references(ledger)),
      });
    const affordable = affordableRuns(
      addSpend(...planned.map((p) => p.spend)),
      running.size,
      limits,
    );
    const room = Math.min(
      affordable,
      concurrency - running.size,
      request.max_nodes - tried.size,
    );
    stopped ||= (await context.probe.stopRequested?.(workspace)) === true;
    const ready =
      stopped || halted() ? [] : await gate.take(waiting, room, running.size);
    // A planner may stall while the gate is reading memory. Let peers finish before returning.
    if (!halted())
      for (const id of ready) start(ledger, id, waiting.length - ready.length);
    if (running.size === 0)
      return ok({
        ...finishedPlan(planned, ledger, [
          ...(stopped ? [INVENTION_STOPPED] : []),
          ...issues,
          ...(affordable === 0 &&
          waiting.length > 0 &&
          tried.size < request.max_nodes
            ? projectStop(limits)
            : []),
          ...gate.notes(),
        ]),
        ...depthUsed,
        ...(await references(ledger)),
      });
    await settle();
  }
};
