import type { ArchitectureDesign } from "./InventionArchitectureGate.js";
import type { InventionBuildSubmission } from "./InventionBuildSubmission.js";
import {
  addAttemptCost,
  costFields,
  type AttemptCosts,
} from "./InventionDispatchCost.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { runBuilder } from "./InventionDispatchRun.js";
import type { LeafReviews } from "./InventionReviewGate.js";
import { couldNotStart } from "./InventionRunStart.js";
import type {
  Builder,
  DispatchTarget,
  LeafOutcome,
} from "./InventionDispatchTypes.js";

const SUBMIT_TIMEOUT_MS = 300_000;

/** A target plus the builder configuration and command it runs under. */
export interface Job extends DispatchTarget {
  readonly builder: Builder;
  readonly command: readonly string[];
  readonly reviews?: LeafReviews;
  readonly submitTimeoutMs?: number;
  readonly expectedDesign?: ArchitectureDesign;
}

/**
 * The build submission for one attempt. Red checks stage files under `.ia/` per workspace, so
 * with concurrent builders they run in a sandbox copy, as reverify does.
 */
export const submission = (
  target: Job,
  files: readonly string[],
  requireRed: boolean,
  testFiles: readonly string[] = [],
): InventionBuildSubmission =>
  ({
    workspace: target.workspace,
    node_id: target.node_id,
    files: [...files],
    test_files: [...testFiles],
    edited_files: [],
    require_red: requireRed,
    ...(requireRed && target.builder.concurrency > 1 && { isolate: true }),
    timeout_ms: target.submitTimeoutMs ?? SUBMIT_TIMEOUT_MS,
    agent: target.agent,
    ...(target.expectedDesign !== undefined && {
      expectedDesign: target.expectedDesign,
    }),
  }) as InventionBuildSubmission;

export const modelsOf = (models: readonly string[]) =>
  models.length > 0 ? { models: [...models] } : {};

/** What the attempts so far cost, which models they used and their last log. */
export interface Seen {
  readonly costs: AttemptCosts;
  readonly models: readonly string[];
  readonly log?: string | undefined;
}

/** The outcome of a leaf after `attempts` attempts, with what the attempts cost and logged. */
export const settled = (
  job: Job,
  attempts: number,
  fields: Omit<LeafOutcome, "node_id" | "attempts">,
  seen: Seen,
): LeafOutcome => ({
  node_id: job.node_id,
  attempts,
  ...fields,
  ...costFields(seen.costs),
  ...modelsOf(seen.models),
  ...(seen.log !== undefined && { log: seen.log }),
});

/** Take the attempt's cost, and say why the builder could not start when it did not. */
export const takeCost = async (
  context: InventionServiceContext,
  job: Job,
  attempt: {
    readonly ran: Awaited<ReturnType<typeof runBuilder>>;
    readonly costs: AttemptCosts;
    readonly used: string | undefined;
  },
): Promise<{ costs: AttemptCosts; notStarted: string | undefined }> => {
  const costs = await addAttemptCost(context, job, attempt.costs, attempt.used);
  return {
    costs,
    notStarted: couldNotStart(attempt.ran.result, {
      preset: job.builder.command === undefined && attempt.used !== undefined,
      // A store that keeps no costs cannot say claude never answered.
      costed:
        costs !== attempt.costs || context.store.takeRunCost === undefined,
    }),
  };
};
