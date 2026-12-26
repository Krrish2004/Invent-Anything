import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { isDecisionFault } from "../../domain/invention/inventionDecisionFault.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import type { Result } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  modelsOf,
  settled,
  submission,
  type Job,
  type Seen,
} from "./InventionDispatchJob.js";
import {
  failureOf,
  refused,
  type splitPlanned,
} from "./InventionDispatchSupport.js";
import { cleanupFields, type AttemptFiles } from "./InventionDispatchClean.js";
import { costFields, type AttemptCosts } from "./InventionDispatchCost.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  runFaultOfRun,
  stalledOutcome,
  submissionFault,
} from "./InventionRunFaults.js";
import type { RunResult } from "./InventionRunStart.js";

const OPERATION = "dispatch_invention";

/** Why a submitted build failed, or null when it passed, and whether the decision (not the builder) is at fault. */
export interface Judged {
  readonly failed: string | null;
  readonly fault: boolean;
  readonly stalled?: RunFault;
}

/**
 * Judge one build submission. A refusal because the leaf's test command could not run, or because a
 * file imports a leaf that is not upstream, is a decision fault: no builder attempt can fix it.
 */
export const judge = (
  submitted: Result<InventionResult, AnalysisError>,
): Judged => {
  const stalled = submissionFault(submitted);
  return {
    failed: failureOf(submitted),
    fault:
      stalled === undefined &&
      !submitted.ok &&
      isDecisionFault(submitted.error),
    ...(stalled !== undefined && { stalled }),
  };
};

/** A builder run that stalled or could not start ends the leaf without cleaning its files. */
export const haltedOutcome = async (
  context: InventionServiceContext,
  job: Job,
  attempt: {
    readonly ran: RunResult;
    readonly notStarted: string | undefined;
    readonly attempts: number;
  },
  seen: Seen,
): Promise<LeafOutcome | undefined> => {
  const fault = await runFaultOfRun(
    context,
    { workspace: job.workspace, briefId: job.node_id, operation: OPERATION },
    attempt.ran,
  );
  if (fault !== undefined)
    return stalledOutcome(job, attempt.attempts, fault, seen);
  if (attempt.notStarted === undefined) return undefined;
  return settled(
    job,
    attempt.attempts,
    {
      passed: false,
      reason: `The builder could not start: ${attempt.notStarted}`,
      not_started: true,
    },
    seen,
  );
};

/** An existing-software pin uses the same refusal classification as a build. */
export const pinnedOutcome = (
  job: Job,
  submitted: Result<InventionResult, AnalysisError>,
): LeafOutcome => {
  const { failed, stalled } = judge(submitted);
  if (stalled !== undefined)
    return stalledOutcome(job, 0, stalled, { costs: {}, models: [] });
  return failed === null
    ? { node_id: job.node_id, attempts: 0, passed: true }
    : refused(job.node_id, failed);
};

/** Judge one attempt: the builder's own failure when it has one, else the submission of its work. */
export const judgeAttempt = async (
  context: InventionServiceContext,
  job: Job,
  attempt: {
    readonly failed: string | null | undefined;
    readonly parts: ReturnType<typeof splitPlanned>;
    readonly testFirst: boolean;
    readonly last: boolean;
  },
  signal?: AbortSignal,
): Promise<Judged> =>
  typeof attempt.failed === "string"
    ? { failed: attempt.failed, fault: false }
    : judge(
        await submitBuildInWorkspace(
          context,
          submission(
            job,
            attempt.parts.sources,
            attempt.testFirst,
            attempt.parts.tests,
          ),
          signal,
          job.reviews?.gate({ last: attempt.last }),
        ),
      );

/** The outcome of a leaf whose attempts ended without a pass: clean up the failed attempts' files and say why. */
export const failedOutcome = async (
  job: Job,
  files: AttemptFiles,
  ended: {
    readonly attempts: number;
    readonly fault: boolean;
    readonly reason: string;
    readonly text: string | undefined;
  },
  seen: {
    readonly costs: AttemptCosts;
    readonly models: readonly string[];
    readonly log: string | undefined;
  },
): Promise<LeafOutcome> => {
  const cleaned = await files.clean(job.node_id, {
    text: ended.text,
    attempt: ended.attempts,
  });
  return {
    node_id: job.node_id,
    attempts: ended.attempts,
    passed: false,
    reason: ended.reason,
    ...(ended.fault && { decision_fault: true as const }),
    ...costFields(seen.costs),
    ...modelsOf(seen.models),
    ...(seen.log !== undefined && { log: seen.log }),
    ...cleanupFields(cleaned),
  };
};
