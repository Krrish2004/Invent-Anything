import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { undoAttempt } from "./InventionAttemptCleanup.js";
import { failureOf } from "./InventionDispatchSupport.js";
import type { HardenRun } from "./InventionHardenLeaf.js";
import { submissionFor } from "./InventionReverifySubmission.js";

/** How a leaf's build is submitted again: no red check, one at a time, five minutes for its tests. */
export const RESUBMIT = {
  require_red: false,
  timeout_ms: 300_000,
  concurrency: 1,
} as const;

/** The id of the node's recorded build when it passes, else null. */
const passingId = (ledger: InventionLedger, id: string): number | null => {
  const node = Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;
  return node === undefined ? null : passingBuildId(node);
};

/** True when the node's recorded build passes. */
export const buildPasses = (ledger: InventionLedger, id: string): boolean =>
  passingId(ledger, id) !== null;

/** What the clean-up put back and removed, and what it could not do. */
export interface Cleaned {
  readonly restored: readonly string[];
  readonly removed: readonly string[];
  readonly problems: readonly string[];
}

/**
 * Make the ledger record the leaf as it was put back. A submit of an attempt can leave the leaf
 * another build than the one it had: a failed one, after a passing trial, or a passing one of the
 * strengthened tests, when the submit answered with an error after its commit. The build the leaf
 * had is then submitted once more. Gives what the ledger still records when that fails, else null.
 */
const recordPutBack = async (
  run: HardenRun,
  now: InventionLedger,
): Promise<string | null> => {
  const { context, job, original } = run;
  const id = job.node_id;
  if (passingId(now, id) === passingId(original, id)) return null;
  const submission = submissionFor(original, id, {
    workspace: job.workspace,
    ...RESUBMIT,
  });
  const submitted = await run.submit(context, submission, run.signal);
  const failure = failureOf(submitted);
  if (failure === null) return null;
  // A refused submit recorded nothing, so the ledger holds what it held; one that ran recorded a failed build.
  return !submitted.ok && buildPasses(now, id)
    ? `The ledger still records the build of an attempt on node ${id}, whose test files IA put back as they were. ${failure}`
    : `The ledger still records a failed build of node ${id}. ${failure}`;
};

/** Roll back this leaf's own files and refresh any build the attempt recorded. */
export const cleanUpLeaf = async (run: HardenRun): Promise<Cleaned> => {
  const { current, restored, removed, problems } = await undoAttempt(run);
  if (current !== undefined) {
    const stale = await recordPutBack(run, current);
    if (stale !== null) problems.push(stale);
  }
  return { restored, removed, problems };
};
