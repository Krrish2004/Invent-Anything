import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { plannedWithBootFiles } from "../../domain/invention/inventionAttemptFiles.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { DispatchInventionInput } from "../../domain/invention/inventionDispatchRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { leafCost } from "../../domain/invention/inventionLeafReview.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { heldLeafNotes } from "../../domain/invention/inventionRunOwners.js";
import { ok, type Result } from "../../domain/result.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import {
  affordableRuns,
  projectStop,
  workBudget,
  type WorkBudget,
} from "./InventionBudget.js";
import { runJournal } from "./InventionRunJournal.js";
import { dispatchAgent, recoverAtEntry } from "./InventionActiveRunsEntry.js";
import { glueCount, glueStep } from "./InventionDispatchGlue.js";
import {
  repairFailedGlue,
  withGlueRepair,
} from "./InventionDispatchGlueRepair.js";
import type { RepairOutcome } from "./InventionRepairWorkflow.js";
import { dispatchLeaf } from "./InventionDispatchLeaf.js";
import { dispatchCandidates, readied } from "./InventionDispatchReady.js";
import { finishedNow, previewOf } from "./InventionDispatchResult.js";
import { referenceLimitationsOf } from "./InventionReferences.js";
import {
  stopsCall,
  type Builder,
  type LeafOutcome,
} from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { widthGate } from "./InventionResourceGate.js";
import {
  readyToBuild,
  workspaceArchitectureBuildGate,
} from "./InventionArchitectureGate.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "dispatch_invention";

type Request = DispatchInventionInput;
type Outcome = Promise<Result<InventionResult, AnalysisError>>;

interface Extras extends WorkBudget {
  readonly skipGlue?: ReadonlySet<string>;
  readonly onHeld?: (claims: InventionClaim[]) => void;
}

/**
 * The files each batch leaf must not touch: the files the other leaves in the batch plan, and the
 * kernel boot test files those plans imply, which a sibling writes without having planned them.
 */
export const rivalsOf = (
  ledger: InventionLedger,
  batch: readonly string[],
  id: string,
): string[] =>
  batch
    .filter((other) => other !== id)
    .flatMap((other) => plannedWithBootFiles(ledger, other));

/** Hand every leaf of the batch to the builder at once; each row joins `dispatched` as its leaf settles. */
const runBatch = async (
  context: InventionServiceContext,
  round: {
    readonly workspace: string;
    readonly ledger: InventionLedger;
    readonly batch: readonly string[];
    readonly builder: Builder;
    readonly dispatched: LeafOutcome[];
    readonly journal: ReturnType<typeof runJournal>;
    /** The rows this call expects in all, for the progress events. */
    readonly total: number;
  },
  signal?: AbortSignal,
): Promise<void> => {
  const { workspace, ledger, batch, dispatched, total } = round;
  await Promise.all(
    batch.map(async (id, index) => {
      const outcome = await dispatchLeaf(
        context,
        {
          workspace,
          node_id: id,
          agent: await dispatchAgent(context.probe, index),
          rivals: rivalsOf(ledger, batch, id),
          report: (event) =>
            context.progress?.(
              progressEvent(OPERATION, event, {
                done: dispatched.length,
                total,
                node_id: id,
              }),
            ),
        },
        round.builder,
        signal,
      );
      dispatched.push(outcome);
      await round.journal.settle({ dispatched: [outcome] });
    }),
  );
};

const prepareDispatch = async (
  context: InventionServiceContext,
  request: Request,
  extras: Extras,
) => {
  const { workspace } = request;
  if (request.apply) {
    const architecture = await workspaceArchitectureBuildGate(
      context.store,
      workspace,
      OPERATION,
    );
    if (!architecture.ok) return architecture;
  }
  const ready = await readied(context, workspace);
  if (!ready.ok) return ready;
  if (request.apply) await recoverAtEntry(context, workspace, OPERATION);
  const limits = await workBudget(context, request, OPERATION, extras);
  if (!limits.ok) return limits;
  const journal = runJournal(
    context,
    workspace,
    OPERATION,
    extras.journalIssues,
  );
  const repair = (dispatched: LeafOutcome[], signal?: AbortSignal) =>
    repairFailedGlue(
      context,
      {
        workspace,
        dispatched,
        budgetUsd: limits.value.budgetUsd,
        journalIssues: journal.issues,
      },
      signal,
    );
  return ok({ ...ready.value, journal, limits: limits.value, repair });
};

/** Dispatch leaves and build the splits they ready. Both share the row limit. */
export const dispatchInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
  signal?: AbortSignal,
  extras: Extras = {},
): Outcome => {
  const { workspace } = request;
  const ready = await prepareDispatch(context, request, extras);
  if (!ready.ok) return ready;
  const { store, builder, command, small, journal, limits } = ready.value;
  const dispatched: LeafOutcome[] = [];
  const tried = new Set<string>();
  const gate = widthGate(context.probe, "builders");
  let repaired: RepairOutcome | undefined;
  for (;;) {
    const candidates = await dispatchCandidates(context, store, request, tried);
    if (!candidates.ok) return candidates;
    const { ledger, live, ids, open } = candidates.value;
    if (!request.apply) {
      const leaves = open.slice(0, request.limit);
      return ok({
        ...previewOf(ledger, leaves, command, small),
        ...(await referenceLimitationsOf(
          context,
          workspace,
          ledger,
          OPERATION,
        )),
      });
    }
    const finish = async (stopped = false, notes: string[] = []): Outcome => {
      extras.onHeld?.(live);
      // Glue can be replaced in place by a repair. Only its final verdict is settled.
      const glue = dispatched.filter((row) => row.glue);
      if (glue.length) await journal.settle({ dispatched: glue });
      const final = finishedNow(
        store,
        {
          request,
          dispatched,
          leaves: tried.size,
          skipGlue: extras.skipGlue,
          small,
          ...(stopped && { stopped: true as const }),
          notes: [
            ...journal.issues,
            ...notes,
            ...gate.notes(),
            ...heldLeafNotes(live, ids),
          ],
        },
        context,
      );
      return withGlueRepair(final, repaired);
    };
    const architecture = await readyToBuild(
      context.store,
      workspace,
      ledger,
      OPERATION,
    );
    if (!architecture.ok)
      return dispatched.length === 0
        ? architecture
        : finish(false, [messageOf(architecture.error)]);
    if ((await context.probe.stopRequested?.(workspace)) === true)
      return finish(true);
    if (journal.issues.size || dispatched.some(stopsCall)) return finish();
    // Leaves and glued splits share the limit: every row so far has taken one place.
    const glued = glueCount(dispatched);
    const room = Math.max(0, request.limit - tried.size - glued);
    // With a budget, a batch takes only the leaves whose estimated run still fits it.
    const affordable = affordableRuns(
      addSpend(repaired?.spend, ...dispatched.map(leafCost)),
      0,
      limits,
    );
    const batch = await gate.take(
      open,
      Math.min(builder.concurrency, room, affordable),
    );
    if (batch.length === 0) {
      const again = await glueStep(
        context,
        { request, dispatched, tried, skip: extras.skipGlue },
        signal,
      );
      if (!again.ok) return again;
      if (again.value) continue;
      if (request.repair === true && repaired === undefined) {
        const fixed = await ready.value.repair(dispatched, signal);
        if (!fixed.ok) return fixed;
        repaired = fixed.value;
        if (repaired?.repair.stopped === "done") continue;
      }
      // A failed glue build is recorded too, so the result is read from the ledger as it is now.
      const blocked = budgetHeld(repaired, affordable, room, open);
      return finish(false, blocked ? projectStop(limits) : []);
    }
    for (const id of batch) tried.add(id);
    const rest = open.length - batch.length;
    const total = Math.min(request.limit, tried.size + glued + rest);
    await runBatch(
      context,
      { workspace, ledger, batch, builder, dispatched, total, journal },
      signal,
    );
  }
};

const budgetHeld = (
  repaired: RepairOutcome | undefined,
  affordable: number,
  room: number,
  open: readonly string[],
) =>
  repaired?.repair.stopped === "budget" ||
  (affordable === 0 && room > 0 && open.length > 0);
