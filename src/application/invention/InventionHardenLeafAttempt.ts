import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { reverifySubmission } from "./InventionColocatedTests.js";
import { failureOf } from "./InventionDispatchSupport.js";
import type { HardenRun } from "./InventionHardenLeaf.js";
import { attemptTests, remembered } from "./InventionAttemptCleanup.js";
import { beforeChecks } from "./InventionAttemptSnapshot.js";
import { buildPasses, RESUBMIT } from "./InventionHardenLeafCleanup.js";
import {
  cut,
  messageOf,
  OUTPUT_LIMIT,
  type RunResult,
} from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "harden_invention";
const TRIAL_TIMEOUT_MS = 300_000;

/** What one builder attempt came to, once IA put the tests-only rule in force. */
export interface Strengthening {
  /** Why the attempt failed; null when the strengthened tests passed their trial and their build was recorded. */
  readonly failed: string | null;
  /** True when no further attempt may run: IA could not put the rule in force, or the builder ended cleanly having changed nothing. */
  readonly halt?: true;
  /** Source files the builder changed, which IA put back. */
  readonly restored: readonly string[];
  /** New files that are not tests of the leaf, which IA removed. */
  readonly removed: readonly string[];
}

/** The leaf with the rule in force: what to submit, and which of its test files are new or changed. */
interface Enforced {
  readonly submission: SubmitInventionBuildInput;
  readonly changedTests: readonly string[];
  readonly created: readonly string[];
  readonly restored: readonly string[];
  readonly removed: readonly string[];
}

const halted = (
  failed: string,
  restored: readonly string[] = [],
  removed: readonly string[] = [],
): Strengthening => ({ failed, halt: true, restored, removed });

/**
 * The ledger to submit from: the current one while the leaf's build passes, else the one read
 * before the builder ran. A submit of an earlier attempt can record a failed build, and a failed
 * build takes no new colocated test.
 */
const passingLedger = (
  run: HardenRun,
  now: InventionLedger,
): InventionLedger => (buildPasses(now, run.job.node_id) ? now : run.original);

/** Restore protected sources before considering any new or changed tests. */
const enforce = async (run: HardenRun): Promise<Enforced | Strengthening> => {
  const { context, job, snapshot } = run;
  const restored = await snapshot.restore(run.sources);
  if (!restored.ok)
    return halted(
      `IA could not put the source files back: ${messageOf(restored.error)}`,
    );
  const loaded = await loadInventionLedger(
    context.store,
    job.workspace,
    OPERATION,
  );
  if (!loaded.ok) return halted(messageOf(loaded.error), restored.value);
  const submission = await reverifySubmission(
    context,
    passingLedger(run, loaded.value),
    job.node_id,
    { workspace: job.workspace, ...RESUBMIT },
  );
  const tests = new Set(submission.test_files);
  const { tests: created, problem } = await attemptTests(run, loaded.value);
  if (problem !== undefined) return halted(problem, restored.value);
  const changed = await snapshot.changed();
  if (!changed.ok)
    return halted(
      `IA could not compare the test files: ${messageOf(changed.error)}`,
      restored.value,
    );
  const added = created.filter((path) => tests.has(path));
  const allowed = new Set(remembered(run));
  for (const path of run.sources) allowed.delete(path);
  const edited = changed.value.filter((path) => allowed.has(path));
  return {
    submission,
    created,
    changedTests: [...edited, ...added],
    restored: restored.value,
    removed: [],
  };
};

/** Why the builder's own run failed, in the words dispatch uses; null when it exited with 0. */
const builderFailure = (ran: RunResult): string | null => {
  if (!ran.ok) return `Builder could not run: ${messageOf(ran.error)}`;
  const { exit_code, timed_out, output_tail } = ran.value;
  if (exit_code === 0 && !timed_out) return null;
  const how = timed_out ? "timed out" : `exited with ${exit_code}`;
  return `Builder ${how}.\n${cut(output_tail)}`.trimEnd();
};

/** The end of the builder's output, where its last message is: at most `OUTPUT_LIMIT` characters. */
const lastWords = (ran: RunResult): string => {
  const said = ran.ok ? ran.value.output_tail.trimEnd() : "";
  return said.length <= OUTPUT_LIMIT
    ? said
    : `…${said.slice(1 - OUTPUT_LIMIT)}`;
};

/** Run the leaf's tests as the submission will; why they fail, or null when they pass. */
const trial = async (
  run: HardenRun,
  command: readonly string[] | undefined,
): Promise<string | null> => {
  const { job } = run;
  if (command === undefined)
    return `Node ${job.node_id} records no test command, so its strengthened tests cannot be tried.`;
  const tried = await run.context.probe.runTest(
    job.workspace,
    command,
    TRIAL_TIMEOUT_MS,
    run.signal,
  );
  if (!tried.ok)
    return `The strengthened tests fail:\n${messageOf(tried.error)}`;
  const { exit_code, timed_out, output_tail } = tried.value;
  if (exit_code === 0 && !timed_out) return null;
  const limit = timed_out ? "The test run timed out.\n" : "";
  return `The strengthened tests fail:\n${limit}${cut(output_tail)}`.trimEnd();
};

/** Why the attempt failed, or null when the strengthened tests passed their trial and their build was recorded. */
const verdictOf = async (
  run: HardenRun,
  ran: RunResult,
  leaf: Enforced,
): Promise<string | null> => {
  const own = builderFailure(ran);
  if (own !== null) return own;
  // A leaf counts as strengthened only when its tests changed: no trial and no build otherwise.
  if (leaf.changedTests.length === 0)
    return `The builder changed no test file.\n${lastWords(ran)}`.trimEnd();
  const held = await run.context.probe.snapshotFiles?.(
    run.job.workspace,
    [...remembered(run), ...leaf.created],
    OPERATION,
  );
  if (held === undefined) return "This IA cannot snapshot files.";
  if (!held.ok) return messageOf(held.error);
  beforeChecks(run.snapshot, held.value, leaf.created, () =>
    attemptTests(run, run.original),
  );
  const failing = await trial(run, leaf.submission.test_command);
  if (failing !== null) return failing;
  // Only now may the ledger gain a build.
  const submitted = await run.submit(run.context, leaf.submission, run.signal);
  return failureOf(submitted);
};

/**
 * Judge one builder run on a weak leaf. The rule is put in force first, whatever the builder did.
 * Then the run counts only when the builder itself succeeded, a test file of the leaf is new or
 * changed, and the leaf's tests pass a trial; only then is the build submitted. A builder that
 * ended cleanly and left nothing for IA to keep or undo has given its answer (the brief tells it to
 * write no test for an equivalent mutant), so no further run is paid for: the attempts halt.
 */
export const judgeStrengthening = async (
  run: HardenRun,
  ran: RunResult,
): Promise<Strengthening> => {
  const leaf = await enforce(run);
  if ("failed" in leaf) return leaf;
  const { restored, removed } = leaf;
  const failed = await verdictOf(run, ran, leaf);
  const touched = leaf.changedTests.length + restored.length + removed.length;
  // With no changed test the verdict above is a failure, so an idle run never ends as a success.
  const idle = builderFailure(ran) === null && touched === 0;
  return { failed, ...(idle && { halt: true as const }), restored, removed };
};
