import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { SurveyInventionTestsInput } from "../../domain/invention/inventionSurveyRequests.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { noChangedLeavesNote } from "./InventionChangedLeaves.js";
import { refuse, targetsOf, unsupported } from "./InventionSurveyTargets.js";
import { confirmNode } from "./InventionSurveyConfirm.js";
import { surveyNode, type SurveyedNode } from "./InventionSurveyNode.js";
import {
  appendOrNote,
  currentRow,
  journalRow,
  readJournal,
  resumedSurvey,
  type NodeSurvey,
} from "./InventionSurveyResume.js";
import { survivingFailure } from "./InventionSurveyFailure.js";
import { retryAlone, needsRetry } from "./InventionSurveyRetry.js";
import { runPool, withRoots } from "./InventionSurveyWorkers.js";

const OPERATION = "survey_invention_tests";

type Request = SurveyInventionTestsInput;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

type PendingScope = {
  readonly ledger: InventionLedger;
  readonly tick: (event: string, id: string, advance: boolean) => void;
};

/** Journal a finished node (a failed append becomes a limitation) and count it done. */
const recordOf =
  (context: InventionServiceContext, request: Request, scope: PendingScope) =>
  async (id: string, surveyed: SurveyedNode): Promise<NodeSurvey> => {
    const { survivors, pending: _pending, ...result } = surveyed;
    const node = scope.ledger.nodes[id] as InventionNode;
    const note = await appendOrNote(
      context.store,
      request.workspace,
      journalRow(
        { id, buildId: passingBuildId(node) ?? 0 },
        result.row,
        survivors,
      ),
      OPERATION,
    );
    scope.tick("surveyed", id, true);
    return {
      ...result,
      limitations: [...result.limitations, ...(note === null ? [] : [note])],
    } as NodeSurvey;
  };

/** Survey the pending nodes, at most `workers` at once, each worker in its own root; results keep the pending order. */
const surveyPending = async (
  context: InventionServiceContext,
  request: Request,
  scope: {
    readonly ledger: InventionLedger;
    readonly pending: readonly string[];
    readonly signal?: AbortSignal;
    readonly tick: (event: string, id: string, advance: boolean) => void;
  },
): Promise<Result<readonly NodeSurvey[], AnalysisError>> => {
  const { ledger, pending, signal, tick } = scope;
  if (pending.length === 0) return ok([]);
  // The nodes that really run side by side; a retry alone is for them only.
  const count = Math.min(request.concurrency, pending.length);
  const rootScope = {
    workspace: request.workspace,
    operation: OPERATION,
    isolate: request.isolate,
  };
  return withRoots(context.probe, { ...rootScope, count }, async (roots) => {
    const confirm =
      request.isolate && context.probe.confirmMutant !== undefined;
    const record = recordOf(context, request, scope);
    const attempt = async (root: string, id: string, defer: boolean) => {
      const node = ledger.nodes[id] as InventionNode;
      tick("started", id, false);
      const surveyed = await survivingFailure(
        id,
        () =>
          surveyNode(context, request, node, {
            root,
            confirm,
            ...(signal === undefined ? {} : { signal }),
          }),
        signal,
      );
      if (!surveyed.ok) return surveyed;
      // A node that failed is reported but not journaled: resume surveys it again.
      if (!("survivors" in surveyed.value)) return surveyed;
      if (surveyed.value.pending !== undefined) return surveyed;
      // Under load a failed baseline waits for its retry alone, which journals the node.
      if (defer && needsRetry(surveyed.value)) return surveyed;
      return ok(await record(id, surveyed.value));
    };
    // A deferred node whose retry could not start is journaled with its first result.
    const settle = async (id: string, value: NodeSurvey) =>
      "survivors" in value ? record(id, value as SurveyedNode) : value;
    const first = await runPool(
      pending,
      roots
        .slice(0, count)
        .map((root) => (id: string) => attempt(root, id, count > 1)),
      (r) => !r.ok,
    );
    const done =
      count > 1
        ? await retryAlone(
            context.probe,
            {
              ...rootScope,
              concurrency: count,
              attempt: (root, id) => attempt(root, id, false),
              settle,
              ...(signal === undefined ? {} : { signal }),
            },
            first,
            pending,
          )
        : first;
    // After an error (a cancellation) no node is confirmed or journaled; resume surveys it again.
    const stopped = done.some((r) => r !== undefined && !r.ok);
    // Confirmations run here, after every concurrent worker has finished, one mutant at a time.
    const outcomes: NodeSurvey[] = [];
    for (const [index, r] of done.entries()) {
      if (r === undefined) continue;
      if (!r.ok) return r;
      const waiting = (r.value as SurveyedNode).pending;
      if (waiting === undefined || stopped) {
        outcomes.push(r.value);
        continue;
      }
      const confirmed = await survivingFailure(
        waiting.node.node_id,
        () => confirmNode(context, request, waiting, signal),
        signal,
      );
      if (!confirmed.ok) return confirmed;
      if (!("survivors" in confirmed.value)) {
        outcomes.push(confirmed.value);
        continue;
      }
      const limited = await record(pending[index] as string, {
        ...confirmed.value,
        limitations: [...r.value.limitations, ...confirmed.value.limitations],
      });
      outcomes.push(limited);
    }
    return ok(outcomes);
  });
};

/** Run the mutation check across built leaves (or the named nodes) and report scores and briefs, journaled and resumable. */
export const surveyInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
  signal?: AbortSignal,
): Outcome => {
  const { workspace } = request;
  const { store } = context;
  const refused = unsupported(context, request);
  if (refused !== undefined) return refused;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const targets = await targetsOf(context, ledger, request);
  if (!targets.ok) return targets;
  if (targets.value.length === 0 && request.changed_since !== undefined)
    return ok({
      ...projectInvention(ledger),
      survey: [],
      briefs: [],
      limitations: [noChangedLeavesNote(request.changed_since)],
    });
  if (context.probe.mutationCheck === undefined)
    return refuse(
      "workspace",
      "This server cannot run mutation checks: the probe lacks mutationCheck.",
    );
  const journal = request.resume
    ? await readJournal(store, workspace, OPERATION)
    : undefined;
  if (journal !== undefined && !journal.ok) return journal;
  const total = targets.value.length;
  let done = 0;
  const tick = (event: string, id: string, advance: boolean) => {
    if (advance) done += 1;
    context.progress?.(
      progressEvent(OPERATION, event, { done, total, node_id: id }),
    );
  };
  const resumed = new Map<string, NodeSurvey>();
  for (const id of targets.value) {
    const row =
      journal === undefined ? undefined : currentRow(journal.value, ledger, id);
    if (row === undefined) continue;
    resumed.set(id, resumedSurvey(ledger, row, request.min_score));
    tick("resumed", id, true);
  }
  const pending = targets.value.filter((id) => !resumed.has(id));
  const surveyed = await surveyPending(context, request, {
    ledger,
    pending,
    tick,
    ...(signal === undefined ? {} : { signal }),
  });
  if (!surveyed.ok) return surveyed;
  const fresh = new Map(pending.map((id, i) => [id, surveyed.value[i]]));
  const ordered = targets.value.map(
    (id) => resumed.get(id) ?? (fresh.get(id) as NodeSurvey),
  );
  const limitations = ordered.flatMap((o) => o.limitations);
  if (resumed.size > 0)
    limitations.push(
      `${resumed.size} node(s) were resumed from the survey journal at their current build; their scores and briefs come from the journaled run, not this one.`,
    );
  return ok({
    ...projectInvention(ledger),
    survey: ordered.map((o) => o.row),
    briefs: ordered.flatMap((o) => (o.brief === null ? [] : [o.brief])),
    ...(limitations.length > 0 && { limitations }),
  });
};
