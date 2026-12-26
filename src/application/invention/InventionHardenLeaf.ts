import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { HardenedLeaf } from "../../domain/invention/inventionHardenRounds.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { Stalled } from "../../domain/invention/inventionRunFault.js";
import type { Result } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { Builder } from "./InventionDispatchTypes.js";
import {
  HARDEN_CANCELLED,
  runHardenAttempts,
  type HardenAttemptTally,
  type HardenAttemptsEnd,
} from "./InventionHardenLeafAttempts.js";
import type { BuilderBudget } from "./InventionHardenLeafBudget.js";
import { cleanUpLeaf, type Cleaned } from "./InventionHardenLeafCleanup.js";
import { prepareStrengthening } from "./InventionHardenLeafStart.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";

const NOTHING: Cleaned = { restored: [], removed: [], problems: [] };

type Paths = Promise<Result<readonly string[], AnalysisError>>;

/** The bytes of some workspace files as they were when the snapshot was taken. */
interface FileSnapshot {
  /** Rewrite every remembered file, or only those named, that differs now or was deleted; the paths rewritten, sorted. */
  readonly restore: (only?: readonly string[]) => Paths;
  /** The remembered files that differ now or were deleted, sorted; writes nothing. */
  readonly changed: () => Paths;
}

/** The probe member that strengthening needs beyond the build probe. */
export interface InventionHardenProbe {
  /** Keep the bytes of the listed files in memory; a file that does not exist is not remembered. */
  readonly snapshotFiles?: (
    workspace: string,
    paths: readonly string[],
    operation: string,
  ) => Promise<Result<FileSnapshot, AnalysisError>>;
}

/** The service context with a probe that may snapshot files. */
export type HardenContext = InventionServiceContext & {
  readonly probe: InventionHardenProbe;
};

/** One weak leaf to strengthen: the survey's strengthen brief, and the builder that gets it. */
export interface StrengthenJob {
  readonly workspace: string;
  readonly node_id: string;
  readonly brief: string;
  readonly builder: Builder;
  readonly command: readonly string[];
  readonly budget?: BuilderBudget;
}

/** What one strengthening works with, once it may start. */
export interface HardenRun {
  readonly context: HardenContext;
  readonly job: StrengthenJob;
  /** The ledger read before the builder ran: the leaf's build passes in it. */
  readonly original: InventionLedger;
  /** The leaf's source files, which a builder may not change. */
  readonly sources: readonly string[];
  readonly snapshot: FileSnapshot;
  /** The workspace's files before the builder ran; undefined when they could not be listed. */
  readonly before: readonly string[] | undefined;
  /** The builder's brief: the strengthen brief, then the rules of the task. */
  readonly text: string;
  readonly writeBrief: NonNullable<InventionLedgerStore["writeBrief"]>;
  readonly submit: typeof submitBuildInWorkspace;
  readonly signal: AbortSignal | undefined;
}

const unexpected = (cause: unknown): string =>
  `IA stopped on an unexpected error: ${cause instanceof Error ? cause.message : String(cause)}`;

/** Attempts that threw: a port is meant to answer with a Result, and the leaf must be put back all the same. */
const crashed = (cause: unknown): HardenAttemptsEnd => ({
  failed: unexpected(cause),
});

const uncleaned = (cause: unknown): Cleaned => ({
  ...NOTHING,
  problems: [unexpected(cause)],
});

const sorted = (paths: readonly string[]): string[] =>
  [...new Set(paths)].sort();

/**
 * Strengthen the tests of one weak leaf. The builder gets the survey's strengthen brief with the
 * rules of the task and may only add or change the leaf's test files: after each run IA puts back
 * the source files it changed and removes new files that are not the leaf's tests. The ledger gains
 * a build only when a test file changed and the strengthened tests pass. A leaf that could not be
 * strengthened is put back as it was. One leaf at a time: with two builders at work a new test file
 * could not be attributed to a leaf. Never throws.
 */
export const strengthenLeaf = async (
  context: HardenContext,
  job: StrengthenJob,
  signal?: AbortSignal,
  ports: { readonly submit: typeof submitBuildInWorkspace } = {
    submit: submitBuildInWorkspace,
  },
): Promise<HardenedLeaf & { readonly stalled?: Stalled }> => {
  const held = { submit: ports.submit, signal };
  const run =
    signal?.aborted === true
      ? HARDEN_CANCELLED
      : await prepareStrengthening(context, job, held).catch(unexpected);
  if (typeof run === "string")
    return {
      node_id: job.node_id,
      attempts: 0,
      strengthened: false,
      reason: run,
    };
  const tally: HardenAttemptTally = {
    attempts: 0,
    costs: {},
    restored: new Set(),
    removed: new Set(),
  };
  const ended = await runHardenAttempts(run, tally).catch(crashed);
  const cleaned =
    ended.failed === null ? NOTHING : await cleanUpLeaf(run).catch(uncleaned);
  const restored = sorted([...tally.restored, ...cleaned.restored]);
  const removed = sorted([...tally.removed, ...cleaned.removed]);
  return {
    node_id: job.node_id,
    attempts: tally.attempts,
    strengthened: ended.failed === null,
    // The clean-up can meet the problem that halted the attempts: it is said once.
    ...(ended.failed !== null && {
      reason: [...new Set([ended.failed, ...cleaned.problems])].join("\n"),
    }),
    ...(ended.notStarted === true && { not_started: true as const }),
    ...(ended.stalled !== undefined && { stalled: ended.stalled }),
    ...(tally.costs.spend !== undefined && { spend: tally.costs.spend }),
    ...(restored.length > 0 && { restored }),
    ...(removed.length > 0 && { removed }),
  };
};
