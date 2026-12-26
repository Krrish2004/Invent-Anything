import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import {
  repairLimitations,
  type RepairInventionInput,
  type RepairResult,
} from "../../domain/invention/inventionRepairRequests.js";
import {
  addSpend,
  NO_SPEND,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import { ok, type Result } from "../../domain/result.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { builderBudgetReached } from "./InventionHardenLeafBudget.js";
import { progressFor } from "./InventionProgress.js";
import { builderAllowance } from "./InventionBudget.js";
import { recordBuilderWork } from "./InventionToolCosts.js";
import { settleRepaired } from "./InventionRepairDefects.js";
import { repairTargetOf } from "./InventionRepairTargets.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import type {
  Ready,
  RepairEntry,
  RepairOutcome,
  RepairWorkflowPorts,
} from "./InventionRepairWorkflow.js";

const OPERATION = "repair_invention";

/** Everything the repair of one call's nodes works with: the context, the request, the ports, the nodes selected, what readiness settled and the signal. */
export interface RepairSite {
  readonly context: HardenContext;
  readonly request: RepairInventionInput;
  readonly ports: RepairWorkflowPorts;
  readonly entries: readonly RepairEntry[];
  readonly ready: Ready;
  readonly signal: AbortSignal | undefined;
}

/** What the loop ended with: one row per node handled, the nodes skipped and their reasons, and why the call stopped. */
interface Ran {
  readonly nodes: RepairRow[];
  readonly notes: string[];
  readonly skipped: RepairResult["skipped"];
  readonly stopped: RepairResult["stopped"];
}

type RepairRow = Awaited<ReturnType<RepairWorkflowPorts["repair"]>>;

/** The spend of the runs that reported one; undefined when no run reported. */
const spendOf = (nodes: readonly RepairRow[]): InventionSpend | undefined => {
  const spends = nodes.flatMap((node) =>
    node.spend === undefined ? [] : [node.spend],
  );
  return spends.length === 0 ? undefined : addSpend(...spends);
};

/**
 * Repair the nodes one at a time, in order: an aborted signal or a reached `max_usd` ends the
 * call, the ledger is read again for each node, and a node whose target cannot be built is
 * skipped with its reason. A repaired node that came from the defect list settles its cases. A
 * builder that could not start or a journal failure ends the call. Only the first `limit` nodes
 * are handled.
 */
const runRepairs = async (
  site: RepairSite,
): Promise<Result<Ran, AnalysisError>> => {
  const { context, request, ports, ready, signal } = site;
  const { workspace } = request;
  const entries = site.entries.slice(0, request.limit);
  const note = progressFor(context, OPERATION);
  const nodes: RepairRow[] = [];
  const notes: string[] = [];
  const journalIssues = ports.journalIssues ?? new Set<string>();
  const skipped: RepairResult["skipped"] = [];
  let stopped: RepairResult["stopped"] =
    site.entries.length > request.limit ? "limit" : "done";
  let spent: InventionSpend = NO_SPEND;
  for (const [index, entry] of entries.entries()) {
    if (signal?.aborted === true) {
      stopped = "cancelled";
      break;
    }
    const budget =
      request.max_usd === undefined
        ? undefined
        : { maxUsd: request.max_usd, spent };
    if (builderBudgetReached(budget)) {
      stopped = "budget";
      break;
    }
    const fresh = await loadInventionLedger(
      context.store,
      workspace,
      OPERATION,
    );
    if (!fresh.ok) return fresh;
    const target = await repairTargetOf(
      context,
      {
        ledger: fresh.value,
        request,
        node_id: entry.node_id,
        ...(entry.suspects !== undefined && { suspects: entry.suspects }),
      },
      signal,
    );
    if (!target.ok) {
      skipped.push({ node_id: entry.node_id, reason: target.error });
      continue;
    }
    note("repairing", index, entries.length, entry.node_id);
    const outcome = await ports.repair(context, target.value, {
      builder: { ...ready.builder, attempts: request.max_repairs },
      command: ready.command,
      ...(budget !== undefined && { budget }),
      ...(signal !== undefined && { signal }),
    });
    spent = addSpend(spent, outcome.spend);
    nodes.push(outcome);
    const recorded = await recordBuilderWork(
      context,
      { workspace, operation: OPERATION },
      { ...outcome, passed: outcome.repaired },
      journalIssues,
    );
    notes.push(...recorded);
    note(
      outcome.repaired ? "repaired" : "failed",
      index + 1,
      entries.length,
      entry.node_id,
    );
    if (entry.ids !== undefined && outcome.repaired)
      await settleRepaired(context, workspace, {
        node_id: entry.node_id,
        ids: entry.ids,
      });
    if (journalIssues.size > 0) {
      stopped = "journal_error";
      break;
    }
    if (outcome.not_started === true || outcome.stalled !== undefined) {
      stopped = "not_started";
      break;
    }
    if (!outcome.repaired && builderBudgetReached(budget, outcome.spend)) {
      stopped = "budget";
      break;
    }
  }
  return ok({ nodes, skipped, stopped, notes });
};

/** The result of an applying call: the projection of the ledger read at the end, the repair's report, the spend and the limitations. */
const finished = async (
  site: RepairSite,
  ran: Ran,
): Promise<Result<RepairOutcome, AnalysisError>> => {
  const { context, request } = site;
  const { workspace } = request;
  const final = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!final.ok) return final;
  const repair: RepairResult = {
    nodes: ran.nodes,
    stopped: ran.stopped,
    skipped: ran.skipped,
  };
  const spend = spendOf(ran.nodes);
  const stalls = ran.nodes.flatMap((node) =>
    node.stalled === undefined ? [] : [stalledNote(node.node_id, node.stalled)],
  );
  const limitations = [
    ...stalls,
    ...repairLimitations(repair),
    ...new Set(ran.notes),
  ];
  return ok({
    ...projectInvention(final.value),
    repair,
    ...(spend !== undefined && { spend }),
    ...(limitations.length > 0 && { limitations }),
  });
};

/** Repair the selected nodes one at a time and build the result: the loop, then the projection of the ledger read at the end with the repair's report. */
export const repairNodes = async (
  site: RepairSite,
): Promise<Result<RepairOutcome, AnalysisError>> => {
  const { request, context } = site;
  const limits = await builderAllowance(context, request, OPERATION);
  if (!limits.ok) return limits;
  const ran = await runRepairs({ ...site, request: limits.value.request });
  if (!ran.ok) return ran;
  ran.value.notes.push(...limits.value.notes(ran.value.stopped));
  return finished(site, ran.value);
};
