import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { z } from "zod";
import type { reverifyInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { postOrder } from "../../domain/invention/inventionTreeShape.js";
import { ok, type Result } from "../../domain/result.js";
import {
  batchedContexts,
  prerunBatch,
  type BatchCache,
} from "./InventionBatchRound.js";
import {
  BATCH_ROUND_LEAVES,
  batchesRounds,
  inPool,
} from "./InventionRoundPlan.js";
import { reverifySubmission } from "./InventionColocatedTests.js";
import { noChangedLeavesNote } from "./InventionChangedLeaves.js";
import { reverifySelection } from "./InventionReverifySelection.js";
import { pending, ready } from "./InventionReverifyPending.js";
import {
  countsAsRebuilt,
  failureReason,
  memoizedScans,
  type Shape,
} from "./InventionReverifySubmission.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { progressFor } from "./InventionProgress.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

type ReverifyInventionInput = z.output<typeof reverifyInventionInputSchema>;
type Rebuilt = { node_id: string; passed: boolean };

/** Rebuild one round concurrently, recording results in completion order; returns the failed nodes and why. */
const runRound = async (
  context: InventionServiceContext,
  round: {
    readonly ledger: InventionLedger;
    readonly batch: readonly string[];
    readonly request: Shape;
    readonly rebuilt: Rebuilt[];
    readonly cache?: BatchCache | undefined;
    readonly total: number;
  },
  signal?: AbortSignal,
): Promise<{ node_id: string; reason: string }[]> => {
  const { ledger, batch, request, rebuilt } = round;
  const note = progressFor(context, "reverify_invention");
  const batched = await batchedContexts(
    context,
    {
      ledger,
      batch,
      workspace: request.workspace,
      timeout_ms: request.timeout_ms,
    },
    signal,
    round.cache,
  );
  const submit = async (id: string) => {
    const result = await submitBuildInWorkspace(
      batched.get(id) ?? context,
      await reverifySubmission(context, ledger, id, request),
      signal,
    );
    const passed = result.ok && result.value.build?.passed === true;
    if (countsAsRebuilt(result)) rebuilt.push({ node_id: id, passed });
    note(passed ? "built" : "failed", rebuilt.length, round.total, id);
    return passed ? null : { node_id: id, reason: failureReason(id, result) };
  };
  // Leaves the batch report covers start no test process; the rest stay within `concurrency`.
  const covered = (id: string) => batched.has(id) && !request.require_red;
  const failures = await Promise.all([
    Promise.all(batch.filter(covered).map(submit)),
    inPool(
      batch.filter((id) => !covered(id)),
      request.concurrency,
      submit,
    ),
  ]);
  return failures.flat().filter((failure) => failure !== null);
};

/** The batched run for every pending leaf of this call, before the first round. */
const prerunAll = async (
  context: InventionServiceContext,
  request: ReverifyInventionInput,
  selection: ReadonlySet<string> | undefined,
  signal?: AbortSignal,
): Promise<BatchCache | undefined> => {
  const { workspace } = request;
  const loaded = await loadInventionLedger(
    context.store,
    workspace,
    "reverify_invention",
  );
  if (!loaded.ok) return undefined;
  const state = await pending(
    context,
    loaded.value,
    workspace,
    request.include_unbuilt,
  );
  // Every leaf this call may rebuild, including those still waiting on upstream rounds.
  const later = postOrder(loaded.value.nodes).filter((id) => {
    const node = loaded.value.nodes[id];
    return (
      node?.decision?.kind === "buildable" &&
      state.statuses.get(id) === "waiting" &&
      (node.build != null || request.include_unbuilt)
    );
  });
  const scope = {
    ledger: loaded.value,
    batch: [...state.queue, ...later].filter(
      (id) => selection?.has(id) ?? true,
    ),
    workspace,
    timeout_ms: request.timeout_ms,
  };
  const note = progressFor(context, "reverify_invention");
  note("prerun", 0, scope.batch.length);
  const cache = await prerunBatch(context, scope, signal);
  note("prerun", scope.batch.length, scope.batch.length);
  return cache;
};

/** Why each node that rebuilt and passed is still stale: its recorded files differ from the workspace. */
const stillStale = (
  rebuilt: readonly Rebuilt[],
  stale: ReadonlySet<string>,
): string[] =>
  rebuilt
    .filter((r) => r.passed && stale.has(r.node_id))
    .map(
      (r) =>
        `Node ${r.node_id} passed its rebuild but its files still differ from the recorded build, so IA did not rebuild it again.`,
    );

/** Rebuild stale nodes from their recorded builds, upstream first, independent nodes together. */
export const reverifyInWorkspace = async (
  raw: InventionServiceContext,
  request: ReverifyInventionInput,
  signal?: AbortSignal,
): Promise<Result<InventionResult, AnalysisError>> => {
  const rebuilt: Rebuilt[] = [];
  const context = memoizedScans(raw);
  const operation = "reverify_invention";
  const { workspace } = request;
  const first = await loadInventionLedger(context.store, workspace, operation);
  if (!first.ok) return first;
  const chosen = await reverifySelection(context, first.value, request);
  if (!chosen.ok) return chosen;
  const selection = chosen.value;
  const scoped = (ids: readonly string[]): string[] =>
    ids.filter((id) => selection?.has(id) ?? true);
  if (selection?.size === 0 && request.changed_since !== undefined) {
    const state = await pending(context, first.value, workspace, false);
    return ok({
      ...projectInvention(first.value, { stale: state.stale }),
      rebuilt,
      remaining: [],
      limitations: [noChangedLeavesNote(request.changed_since)],
    });
  }
  const batching = await batchesRounds(context, workspace);
  // One batched run up front for every pending leaf; rounds then read outcomes from it.
  const cache = batching
    ? await prerunAll(context, request, selection, signal)
    : undefined;
  const note = progressFor(context, operation);
  let total: number | undefined;
  const failed = new Set<string>();
  const reasons: string[] = [];
  for (;;) {
    const loaded = await loadInventionLedger(
      context.store,
      workspace,
      operation,
    );
    if (!loaded.ok) return loaded;
    const state = await pending(
      context,
      loaded.value,
      workspace,
      request.include_unbuilt,
    );
    total ??= scoped(state.queue).length;
    const width = batching ? BATCH_ROUND_LEAVES : request.concurrency;
    const room = Math.min(width, request.limit - rebuilt.length);
    // A node is rebuilt at most once per call: a second try would read the same files.
    const tried = new Set(rebuilt.map((r) => r.node_id));
    const open = scoped(state.queue).filter(
      (id) => !failed.has(id) && !tried.has(id),
    );
    const batch = ready(loaded.value, open, state.statuses).slice(
      0,
      Math.max(room, 0),
    );
    if (batch.length === 0) {
      const unsettled = stillStale(rebuilt, state.stale);
      const all = [...reasons, ...unsettled];
      return ok({
        ...projectInvention(loaded.value, { stale: state.stale }),
        rebuilt,
        remaining: scoped(state.queue),
        ...(all.length > 0 && { limitations: all }),
      });
    }
    const round = await runRound(
      context,
      { ledger: loaded.value, batch, request, rebuilt, cache, total },
      signal,
    );
    note("round", rebuilt.length, total);
    reasons.push(...round.map((r) => r.reason));
    for (const r of round) failed.add(r.node_id);
    // Without keep_going the first failing round ends the call.
    if (round.length > 0 && !request.keep_going) {
      const after = await loadInventionLedger(
        context.store,
        workspace,
        operation,
      );
      if (!after.ok) return after;
      const left = await pending(
        context,
        after.value,
        workspace,
        request.include_unbuilt,
      );
      return ok({
        ...projectInvention(after.value, { stale: left.stale }),
        rebuilt,
        remaining: scoped(left.queue),
        limitations: reasons,
      });
    }
  }
};
