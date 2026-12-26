import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { RepairSuspect } from "../../domain/invention/inventionRepairRequests.js";
import { reverifySubmission } from "./InventionColocatedTests.js";
import { createdTestsOf, type Enforced } from "./InventionRepairJudgeRules.js";
import type { FileSnapshot, RepairState } from "./InventionRepairLeaf.js";
import { runRepairTest } from "./InventionRepairTestRun.js";
import { cut, messageOf } from "./InventionRunStart.js";

/**
 * What one changed suspect came to: its old tests pass on the new source and its new tests fail
 * on the old. The restores it makes are the check's own: the builder's files are put back after
 * each run, so they are not what the judgement names as restored.
 */
export interface Checked {
  /** Why the suspect failed the rules; null when it held or is untested. */
  readonly failed: string | null;
  /** True when restoration or test execution was interrupted. */
  readonly halt?: true;
  /** True when the suspect changed with no new test that fails without the change. */
  readonly untested: boolean;
}

const interrupted = (id: string, reason: string): Checked => ({
  failed: `Node ${id}: ${reason}`,
  halt: true,
  untested: false,
});

const restoreHalt = (error: AnalysisError): Checked => ({
  failed: `IA could not put the files back: ${messageOf(error)}`,
  halt: true,
  untested: false,
});

/** Undo only the temporary swap, without writing over edits made during the test. */
const tryOriginal = async (
  state: RepairState,
  kept: FileSnapshot,
  id: string,
  test: { paths: readonly string[]; command: readonly string[] },
): Promise<Checked | { passed: boolean; output: string }> => {
  const back = await state.snapshot.restore(test.paths);
  if (!back.ok) return restoreHalt(back.error);
  const tried = await runRepairTest(
    state.context,
    state.target,
    test.command,
    state.run.signal,
  );
  const current = await state.snapshot.changed();
  if (!current.ok) return interrupted(id, messageOf(current.error));
  const changed = new Set(current.value);
  const put = await kept.restore(
    back.value.filter((path) => !changed.has(path)),
  );
  if (!put.ok) return restoreHalt(put.error);
  const later = test.paths.filter((path) => changed.has(path));
  if (later.length > 0)
    return interrupted(
      id,
      `Files changed during the test: ${later.join(", ")}`,
    );
  return tried.ok ? tried.value : interrupted(id, tried.error);
};

/**
 * Put the suspect's old tests back, run them on the new source, and put the builder's tests back
 * again; why they failed, or null when they pass.
 */
const oldTestsPass = async (
  state: RepairState,
  suspect: RepairSuspect,
  kept: FileSnapshot,
): Promise<Checked | null> => {
  const id = suspect.node_id;
  const command = suspect.test_command;
  if (command === undefined)
    return {
      failed: `Node ${id} records no test command, so its old tests cannot be tried.`,
      untested: false,
    };
  const tried = await tryOriginal(state, kept, id, {
    paths: suspect.test_files,
    command,
  });
  if ("failed" in tried) return tried;
  if (!tried.passed)
    return {
      failed:
        `Node ${id}: its old tests fail on your change:\n${cut(tried.output)}`.trimEnd(),
      untested: false,
    };
  return null;
};

/**
 * Check one changed suspect: its old tests pass on the new source, and its new tests fail on the
 * old. A suspect with no new test is untested, which with `require_red` is a failure. A restore
 * that fails halts: IA could not put the files back.
 */
export const checkSuspect = async (
  state: RepairState,
  suspect: RepairSuspect,
  rules: Enforced,
  kept: FileSnapshot,
): Promise<Checked> => {
  const { target } = state;
  const id = suspect.node_id;
  const changedTests = suspect.test_files.filter((path) =>
    rules.changedFiles.has(path),
  );
  if (changedTests.length > 0) {
    const old = await oldTestsPass(state, suspect, kept);
    if (old !== null) return old;
  }
  const added = createdTestsOf(suspect, rules.created);
  if (changedTests.length === 0 && added.length === 0)
    return target.require_red
      ? {
          failed: `Node ${id} changed, but no test of it is new: add a test that fails without your change.`,
          untested: false,
        }
      : { failed: null, untested: true };
  const submission = await reverifySubmission(state.context, rules.ledger, id, {
    workspace: target.workspace,
    require_red: false,
    timeout_ms: target.timeout_ms,
    concurrency: 1,
  });
  const command = submission.test_command;
  if (command === undefined)
    return target.require_red
      ? {
          failed: `Node ${id} records no test command, so its new tests cannot be tried against the old code.`,
          untested: false,
        }
      : { failed: null, untested: true };
  const tried = await tryOriginal(state, kept, id, {
    paths: suspect.files,
    command,
  });
  if ("failed" in tried) return tried;
  if (tried.passed)
    return target.require_red
      ? {
          failed: `Node ${id}: its new tests pass on the old code, so they do not show the fault.`,
          untested: false,
        }
      : { failed: null, untested: true };
  return { failed: null, untested: false };
};
