import { setTimeout as delay } from "node:timers/promises";

import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  refusalFault,
  stalledNote,
  stalledOf,
  waitMs,
  type RunFault,
  type Stalled,
} from "../../domain/invention/inventionRunFault.js";
import type { Result } from "../../domain/result.js";
import { settled, type Job, type Seen } from "./InventionDispatchJob.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { messageOf, type RunResult } from "./InventionRunStart.js";

/**
 * How long a wait sleeps past the retry time. A provider names its reset to the minute, so a run
 * that wakes on the dot can meet the same limit; and a retry time that has already passed must
 * not turn a waiting run into a tight loop of runs.
 */
export const RETRY_GRACE_MS = 30_000;

/** Store port for the fault file a run leaves beside its brief; the member is a plain function, safe to detach. */
export interface InventionRunFaultStore {
  /** Read and remove `.ia/briefs/<brief>.fault.json`, the run fault of the run on that brief; null when absent. */
  readonly takeRunFault?: (
    workspace: string,
    briefId: string,
    operation: string,
  ) => Promise<Result<RunFault | null, AnalysisError>>;
}

/** A service context whose store may take run faults; every `InventionServiceContext` is one once its store port extends the fault store. */
export type RunFaultContext = InventionServiceContext & {
  readonly store: InventionRunFaultStore;
};

/** Discard the previous run's fault before starting another run on the same brief. */
export const clearRunFault = async (
  context: RunFaultContext,
  at: {
    readonly workspace: string;
    readonly briefId: string;
    readonly operation: string;
  },
): Promise<string | undefined> => {
  const cleared = await context.store.takeRunFault?.(
    at.workspace,
    at.briefId,
    at.operation,
  );
  return cleared?.ok === false ? messageOf(cleared.error) : undefined;
};

const realSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  delay(ms, undefined, signal === undefined ? {} : { signal });

/**
 * The run fault of one planner, builder or agent run, or undefined when the run is the node's own.
 * The brief's fault file is always taken, so none outlives its run. It is the fault unless the run
 * exited with zero: a run that wrote one never does, so that file is an earlier run's and is
 * dropped. Caller cancellation always takes priority over retry advice.
 */
export const runFaultOfRun = async (
  context: RunFaultContext,
  at: {
    readonly workspace: string;
    readonly briefId: string;
    readonly operation: string;
  },
  ran: RunResult,
): Promise<RunFault | undefined> => {
  const taken = await context.store
    .takeRunFault?.(at.workspace, at.briefId, at.operation)
    .catch(() => undefined);
  const filed = taken?.ok === true ? taken.value : null;
  if (!ran.ok && ran.error._tag === "AnalysisCancelledError") return undefined;
  if (!ran.ok) return filed ?? refusalFault(ran.error);
  const { exit_code: exitCode, timed_out: timedOut } = ran.value;
  return filed === null || (exitCode === 0 && !timedOut) ? undefined : filed;
};

/** The run fault of a build submission IA refused for a reason that is not the node's, else undefined. */
export const submissionFault = (
  submitted: Result<InventionResult, AnalysisError>,
): RunFault | undefined =>
  submitted.ok ? undefined : refusalFault(submitted.error);

/** What a planned or dispatched row says of the run fault that stopped its node: the fault's text (else its note) as the reason, and the `stalled` mark. */
export const stalledFields = (
  nodeId: string,
  fault: RunFault,
): { readonly reason: string; readonly stalled: Stalled } => ({
  reason: fault.detail ?? stalledNote(nodeId, fault),
  stalled: stalledOf(fault),
});

/**
 * The row of a leaf a run fault stopped: not passed, the reason and the `stalled` mark of
 * `stalledFields`, and what the attempts so far cost. It carries no `not_started`: the mark is the
 * row's own, and it says that nothing was counted against the leaf and its files stay.
 */
export const stalledOutcome = (
  job: Job,
  attempts: number,
  fault: RunFault,
  seen: Seen,
): LeafOutcome & { readonly stalled: Stalled } => {
  const { reason, stalled } = stalledFields(job.node_id, fault);
  const row = settled(job, attempts, { passed: false, reason }, seen);
  return { ...row, stalled };
};

/**
 * Sleep until the fault's retry time, plus the grace, and answer true: the caller may go on. False
 * without sleeping when the fault names no time, the time is more than `maxWaitMs` away, or
 * `maxWaitMs` is not positive; false too when the caller aborted before or during the sleep.
 */
export const waitForRetry = async (
  fault: RunFault,
  wait: {
    readonly maxWaitMs: number;
    readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now?: () => Date;
    readonly signal?: AbortSignal;
  },
): Promise<boolean> => {
  const { maxWaitMs, signal } = wait;
  // Asked anew each time: the signal can change while this sleeps.
  const aborted = (): boolean => signal?.aborted === true;
  if (maxWaitMs <= 0 || aborted()) return false;
  const ms = waitMs(fault, wait.now?.() ?? new Date(), maxWaitMs);
  if (ms === undefined) return false;
  try {
    await (wait.sleep ?? realSleep)(ms + RETRY_GRACE_MS, signal);
  } catch (cause) {
    // An abort ends the sleep by rejecting it; any other failure of the timer is the caller's to see.
    if (!aborted()) throw cause;
  }
  return !aborted();
};
