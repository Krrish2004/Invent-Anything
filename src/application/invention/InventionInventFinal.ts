import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventInput } from "../../domain/invention/inventionInventRequests.js";
import { reviewNotes } from "../../domain/invention/inventionLeafReview.js";
import { verifyInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { repairLimitations } from "../../domain/invention/inventionRepairRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { verifyInWorkspace } from "./InventionVerifyWorkflow.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { endToEndGapsOf } from "./InventionEndToEndGaps.js";
import { completenessReport } from "./InventionCompletenessCritic.js";
import { saveCosts } from "./InventionInventCosts.js";
import { workStops } from "./InventionInventStops.js";
import { referenceLimitationsOf } from "./InventionReferences.js";
import { reportedSpend } from "./InventionInventSpend.js";
import { nestedLimitations } from "./InventionNestedChildRow.js";
import { journalCritic } from "./InventionRunJournal.js";
import {
  budgetReached,
  limitationsOf,
  removedOf,
  type Tally,
} from "./InventionInventTally.js";
import { smallModelOf, smallModelPasses } from "./InventionPassTally.js";
import { smallLocUsedOf } from "./InventionSmallLocRouting.js";
import { wholeSuiteReport } from "./InventionWholeSuite.js";

const OPERATION = "invent";

/** The invention as `invent` ends it: verified when asked, else projected from the ledger. */
export const finalResultOf = async (
  context: InventionServiceContext,
  request: InventInput,
  operation: string,
  signal?: AbortSignal,
): Promise<Result<InventionResult, AnalysisError>> => {
  const { workspace } = request;
  if (request.verify)
    return verifyInWorkspace(
      context,
      verifyInventionInputSchema.parse({ workspace }),
      signal,
    );
  const loaded = await loadInventionLedger(context.store, workspace, operation);
  if (!loaded.ok) return loaded;
  return ok({
    ...projectInvention(loaded.value),
    ...(await referenceLimitationsOf(
      context,
      workspace,
      loaded.value,
      operation,
    )),
  });
};

/** Verify (or project) the invention, then report the rounds: spend, entries, removed files and limitations. */
export const finishInvent = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: Tally,
  end: {
    readonly phase: string;
    readonly stuck: boolean;
    readonly signal?: AbortSignal;
  },
): Promise<Result<InventionResult, AnalysisError>> => {
  const { workspace } = request;
  const { signal } = end;
  const finalResult = await finalResultOf(context, request, OPERATION, signal);
  if (!finalResult.ok) return finalResult;
  if (request.verify)
    context.progress?.(
      progressEvent(OPERATION, "verified", {
        done: finalResult.value.verification?.ok ? 1 : 0,
        total: 1,
      }),
    );
  const complete = finalResult.value.phase === "complete";
  const suite = await wholeSuiteReport(
    context,
    { workspace, complete: complete && !signal?.aborted && !tally.notStarted },
    OPERATION,
    signal,
  );
  const critic = await completenessReport(
    context,
    {
      workspace,
      complete: complete && !signal?.aborted,
      ...(signal !== undefined && { signal }),
      beforeRun: async () => {
        if (tally.journalIssues?.size)
          return "The run journal could not be written.";
        if (budgetReached(tally)) return "The run budget is spent.";
        if (await workStops(context, workspace, tally, signal))
          return tally.notStarted?.[0] ?? "The run was cancelled.";
        return undefined;
      },
    },
    OPERATION,
  );
  const issues = tally.journalIssues ?? new Set<string>();
  await journalCritic(
    context,
    { workspace, operation: OPERATION },
    critic,
    issues,
  );
  const small = await smallModelOf(context, workspace);
  const passes = smallModelPasses(tally.dispatched, small);
  const nested = tally.nested ?? [];
  return ok({
    ...finalResult.value,
    ...reportedSpend(tally, critic.spend),
    planned: tally.planned,
    dispatched: tally.dispatched,
    ...(tally.repair !== undefined && { repair: tally.repair }),
    ...(nested.length > 0 && { nested }),
    ...removedOf(tally.dispatched, tally.replans.removed),
    ...suite.fields,
    ...critic.fields,
    ...(passes !== undefined && { small_model_passes: passes }),
    ...(await smallLocUsedOf(context, workspace)),
    ...(tally.smallDepth !== undefined && {
      small_depth_used: tally.smallDepth,
    }),
    limitations: [
      ...issues,
      ...limitationsOf(tally, {
        ...end,
        rounds: request.rounds,
        ready: finalResult.value.ready_to_build,
      }),
      ...nestedLimitations(nested),
      ...reviewNotes(tally.dispatched),
      ...(tally.repair === undefined ? [] : repairLimitations(tally.repair)),
      ...(await saveCosts(context, workspace, tally)),
      ...(await endToEndGapsOf(context, workspace)),
      ...suite.limitations,
      ...critic.limitations,
    ],
  });
};
