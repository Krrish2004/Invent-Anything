import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { leafSpends } from "../../domain/invention/inventionLeafReview.js";
import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import { ok, type Result } from "../../domain/result.js";
import { dispatchGlue } from "./InventionDispatchGlue.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { repairNode } from "./InventionRepairLeaf.js";
import {
  repairInWorkspace,
  type RepairOutcome,
} from "./InventionRepairWorkflow.js";
import { parseInventionRequest } from "./InventionServiceSupport.js";

interface GlueFailures {
  readonly workspace: string;
  readonly dispatched: LeafOutcome[];
  readonly budgetUsd: number | undefined;
  readonly journalIssues?: Set<string>;
}

/** A successful repair already rebuilt the split. Retry the other selected splits once,
 * replacing their failed rows in place so the dispatch count and filter still hold. */
const retryGlue = async (
  context: InventionServiceContext,
  { workspace, dispatched }: GlueFailures,
  { nodes, skipped, stopped }: RepairOutcome["repair"],
  signal?: AbortSignal,
): Promise<Result<null, AnalysisError>> => {
  const repaired = new Set(
    nodes.filter((node) => node.repaired).map((node) => node.node_id),
  );
  const halted =
    stopped === "not_started" ||
    stopped === "cancelled" ||
    signal?.aborted === true ||
    (await context.probe.stopRequested?.(workspace)) === true;
  const retry = (halted ? [] : [...nodes, ...skipped])
    .map((n) => n.node_id)
    .filter((id) => !repaired.has(id));
  const rebuilt = await dispatchGlue(
    context,
    { workspace, node_ids: retry, limit: retry.length },
    signal,
  );
  if (!rebuilt.ok) return rebuilt;
  const byId = new Map(rebuilt.value.map((row) => [row.node_id, row]));
  for (const [index, row] of dispatched.entries()) {
    if (!row.glue || row.passed) continue;
    if (repaired.has(row.node_id))
      dispatched[index] = {
        node_id: row.node_id,
        glue: true,
        passed: true,
        attempts: row.attempts,
      };
    else dispatched[index] = byId.get(row.node_id) ?? row;
  }
  return ok(null);
};

/** One bounded repair call per applied dispatch. Only failed glue from this call is eligible. */
export const repairFailedGlue = async (
  context: InventionServiceContext,
  scope: GlueFailures,
  signal?: AbortSignal,
): Promise<Result<RepairOutcome | undefined, AnalysisError>> => {
  const { workspace, dispatched, budgetUsd } = scope;
  const failed = dispatched.filter((row) => row.glue && !row.passed);
  if (failed.length === 0 || signal?.aborted) return ok(undefined);
  if (await context.probe.stopRequested?.(workspace)) return ok(undefined);
  const left =
    budgetUsd === undefined
      ? undefined
      : budgetUsd - addSpend(...dispatched.flatMap(leafSpends)).usd;
  if (left !== undefined && left <= 0) return ok(undefined);
  const cap = repairInventionInputSchema.shape.max_usd.unwrap().maxValue;
  const base = parseInventionRequest(
    repairInventionInputSchema,
    {
      workspace,
      apply: true,
      ...(left !== undefined && { max_usd: Math.min(left, cap ?? Infinity) }),
    },
    "repair_invention",
  );
  if (!base.ok) return base;
  // These ids came from the ledger. The repair workflow applies its own per-call limit.
  const repaired = await repairInWorkspace(
    context,
    { ...base.value, node_ids: failed.map((row) => row.node_id) },
    { repair: repairNode, journalIssues: scope.journalIssues },
    signal,
  );
  if (!repaired.ok) return repaired;
  const { repair } = repaired.value;
  const rebuilt = await retryGlue(context, scope, repair, signal);
  return rebuilt.ok ? repaired : rebuilt;
};

/** Keep repair costs on their own report. The repair workflow already journals those runs. */
export const withGlueRepair = async (
  result: Promise<Result<InventionResult, AnalysisError>>,
  repaired: RepairOutcome | undefined,
): Promise<Result<InventionResult, AnalysisError>> => {
  const final = await result;
  if (!final.ok || repaired === undefined) return final;
  const { repair, spend, limitations } = repaired;
  return ok({
    ...final.value,
    repair,
    ...(spend !== undefined && { spend: addSpend(final.value.spend, spend) }),
    ...(limitations !== undefined && {
      limitations: [
        ...new Set([...(final.value.limitations ?? []), ...limitations]),
      ],
    }),
  });
};
