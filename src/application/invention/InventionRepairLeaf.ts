import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { Stalled } from "../../domain/invention/inventionRunFault.js";
import type {
  RepairTarget,
  RepairedNode,
} from "../../domain/invention/inventionRepairRequests.js";
import type { Result } from "../../domain/result.js";
import { repairAttemptNote } from "../../domain/invention/inventionRepairBrief.js";
import { addAttemptCost, type AttemptCosts } from "./InventionDispatchCost.js";
import {
  architectureDesignOf,
  attemptArchitectureBuildGate,
} from "./InventionArchitectureGate.js";
import { modelUsed } from "./InventionDispatchModel.js";
import type { Builder } from "./InventionDispatchTypes.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import {
  BUILDER_BUDGET_REACHED,
  builderBudgetReached,
  type BuilderBudget,
} from "./InventionHardenLeafBudget.js";
import { cleanUpRepair, type Cleaned } from "./InventionRepairCleanup.js";
import { judgeRepair } from "./InventionRepairJudge.js";
import {
  type RepairPrepared,
  prepareRepair,
} from "./InventionRepairLeafStart.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  clearRunFault,
  runFaultOfRun,
  stalledFields,
} from "./InventionRunFaults.js";
import {
  couldNotStart,
  messageOf,
  type RunResult,
} from "./InventionRunStart.js";

const OPERATION = "repair_invention";
const CANCELLED = "The run was cancelled.";
const NOTHING: Cleaned = { restored: [], removed: [], problems: [] };

/** The bytes of some workspace files as they were when the snapshot was taken. */
export interface FileSnapshot {
  /** Rewrite every remembered file, or only those named, that differs now or was deleted; the paths rewritten, sorted. */
  readonly restore: (
    only?: readonly string[],
  ) => Promise<Result<readonly string[], AnalysisError>>;
  /** The remembered files that differ now or were deleted, sorted; writes nothing. */
  readonly changed: () => Promise<Result<readonly string[], AnalysisError>>;
}

/** How the repair runs its builder: the configuration whose `attempts` count the runs, the command that gets the brief, and the cancellation signal. */
export interface RepairRunOptions {
  readonly builder: Builder;
  readonly command: readonly string[];
  readonly signal?: AbortSignal;
  readonly budget?: BuilderBudget;
}

/** The ports the repair reaches beyond the context: the rebuild of the failing node's closure through reverify. */
export interface RepairPorts {
  readonly reverify: typeof reverifyInWorkspace;
}

/** What the three steps of a repair share, once it may start. */
export interface RepairState {
  readonly context: HardenContext;
  readonly target: RepairTarget;
  readonly run: RepairRunOptions;
  readonly ports: RepairPorts;
  /** Snapshot A: the bytes of the failing node's tests and of every suspect's files and test files. */
  readonly snapshot: FileSnapshot;
  /** The workspace's files before the first builder ran; undefined when they could not be listed. */
  readonly before: readonly string[] | undefined;
  /** The ledger read in step 1. */
  readonly original: InventionLedger;
}

/** What the attempts spent, and what IA put back and removed after them. */
interface Tally {
  attempts: number;
  costs: AttemptCosts;
  readonly restored: Set<string>;
  readonly removed: Set<string>;
}

/** How the attempts ended: why the node was not repaired (null when it was) and the lists of the run that held. */
interface Ended {
  readonly failed: string | null;
  readonly notStarted?: true;
  readonly stalled?: Stalled;
  readonly changed: readonly string[];
  readonly testsAdded: readonly string[];
  readonly untested: readonly string[];
}

const NO_LISTS = { changed: [], testsAdded: [], untested: [] } as const;

const unexpected = (cause: unknown): string =>
  `IA stopped on an unexpected error: ${cause instanceof Error ? cause.message : String(cause)}`;

/** Attempts that threw: a port is meant to answer with a Result, and the node must be put back all the same. */
const crashed = (cause: unknown): Ended => ({
  failed: unexpected(cause),
  ...NO_LISTS,
});

const uncleaned = (cause: unknown): Cleaned => ({
  ...NOTHING,
  problems: [unexpected(cause)],
});

const sorted = (paths: readonly string[]): string[] =>
  [...new Set(paths)].sort();

/**
 * Hand the repair brief to the builder up to `attempts` times. Each run is judged by
 * `judgeRepair`, and a failed one is told to the next in the brief; the builder's changes stay
 * for the next attempt. A builder that could not start, a cancelled run and a rule IA could not
 * put in force end the attempts at once.
 */
const runAttempts = async (
  prepared: RepairPrepared,
  tally: Tally,
): Promise<Ended> => {
  const { state } = prepared;
  const { context, target, run } = state;
  const { workspace, node_id: id } = target;
  const design = architectureDesignOf(state.original, id);
  const at = { workspace, briefId: id, operation: OPERATION };
  const used = modelUsed(run.builder, undefined);
  let text = prepared.text;
  let failed = "The builder configuration allows no attempt.";
  for (let n = 1; n <= run.builder.attempts; n += 1) {
    if (run.signal?.aborted === true) return { failed: CANCELLED, ...NO_LISTS };
    if (builderBudgetReached(run.budget, tally.costs.spend))
      return { failed: BUILDER_BUDGET_REACHED, ...NO_LISTS };
    const stale = await clearRunFault(context, at);
    if (stale !== undefined)
      return { failed: stale, notStarted: true, ...NO_LISTS };
    const written = await prepared.writeBrief(workspace, id, text, OPERATION);
    if (!written.ok) return { failed: messageOf(written.error), ...NO_LISTS };
    const ready = await attemptArchitectureBuildGate(
      context.store,
      workspace,
      OPERATION,
      design,
    );
    if (!ready.ok) return { failed: messageOf(ready.error), ...NO_LISTS };
    // Not runBuilder: it would overwrite the node's build logs.
    const before = tally.costs;
    let ran: RunResult;
    try {
      ran = await context.probe.runTest(
        workspace,
        [...run.command, written.value],
        run.builder.timeout_ms,
        run.signal,
      );
    } finally {
      tally.costs = await addAttemptCost(context, target, before, used);
    }
    const fault = await runFaultOfRun(context, at, ran);
    if (
      run.signal?.aborted ||
      (!ran.ok && ran.error._tag === "AnalysisCancelledError")
    )
      return { failed: CANCELLED, ...NO_LISTS };
    if (fault !== undefined) {
      const { reason, stalled } = stalledFields(id, fault);
      return { failed: reason, stalled, ...NO_LISTS };
    }
    const stalled = couldNotStart(ran, {
      preset: run.builder.command === undefined && used !== undefined,
      // A store that keeps no costs cannot say claude never answered.
      costed: tally.costs !== before || context.store.takeRunCost === undefined,
    });
    if (stalled !== undefined)
      return {
        failed: `The builder could not start: ${stalled}`,
        notStarted: true,
        ...NO_LISTS,
      };
    tally.attempts = n;
    const judged = await judgeRepair(state, ran);
    for (const path of judged.restored) tally.restored.add(path);
    for (const path of judged.removed) tally.removed.add(path);
    if (judged.failed === null || judged.halt === true)
      return {
        failed: judged.failed,
        changed: judged.changed,
        testsAdded: judged.testsAdded,
        untested: judged.untested,
      };
    failed = judged.failed;
    text = `${text}${repairAttemptNote(n, judged.failed, {
      restored: judged.restored,
      removed: judged.removed,
    })}`;
  }
  return { failed, ...NO_LISTS };
};

/**
 * Repair one failing node: hand the repair brief to the builder, put the rules in force after
 * each run, and record the change through reverify when the suspects hold. A repair that does not
 * hold is put back whole: every remembered file restored, every new file that no node owns
 * removed, and the closure rebuilt once more from the restored files. One repair at a time: the
 * snapshot and the file list are per call. Never throws.
 */
export const repairNode = async (
  context: HardenContext,
  target: RepairTarget,
  run: RepairRunOptions,
  ports: RepairPorts = { reverify: reverifyInWorkspace },
): Promise<RepairedNode & { readonly stalled?: Stalled }> => {
  const prepared =
    run.signal?.aborted === true
      ? CANCELLED
      : await prepareRepair(context, target, run, ports).catch(unexpected);
  if (typeof prepared === "string")
    return {
      node_id: target.node_id,
      attempts: 0,
      repaired: false,
      reason: prepared,
    };
  const tally: Tally = {
    attempts: 0,
    costs: {},
    restored: new Set(),
    removed: new Set(),
  };
  const ended = await runAttempts(prepared, tally).catch(crashed);
  const cleaned =
    ended.failed === null
      ? NOTHING
      : await cleanUpRepair(prepared.state).catch(uncleaned);
  const restored = sorted([...tally.restored, ...cleaned.restored]);
  const removed = sorted([...tally.removed, ...cleaned.removed]);
  return {
    node_id: target.node_id,
    attempts: tally.attempts,
    repaired: ended.failed === null,
    // The clean-up can meet the problem that halted the attempts: it is said once.
    ...(ended.failed !== null && {
      reason: [...new Set([ended.failed, ...cleaned.problems])].join("\n"),
    }),
    ...(ended.notStarted === true && { not_started: true as const }),
    ...(ended.stalled !== undefined && { stalled: ended.stalled }),
    ...(tally.costs.spend !== undefined && { spend: tally.costs.spend }),
    ...(ended.changed.length > 0 && { changed: [...ended.changed] }),
    ...(ended.testsAdded.length > 0 && {
      tests_added: [...ended.testsAdded],
    }),
    ...(ended.untested.length > 0 && { untested: [...ended.untested] }),
    ...(restored.length > 0 && { restored }),
    ...(removed.length > 0 && { removed }),
  };
};
