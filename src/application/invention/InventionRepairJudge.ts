import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { attemptTests } from "./InventionAttemptCleanup.js";
import { beforeChecks } from "./InventionAttemptSnapshot.js";
import { rebuildRequest } from "./InventionRepairCleanup.js";
import {
  enforce,
  halted,
  NO_LISTS,
  testsAddedOf,
  type Enforced,
  type Judged,
} from "./InventionRepairJudgeRules.js";
import { checkSuspect } from "./InventionRepairJudgeSuspect.js";
import type { RepairState } from "./InventionRepairLeaf.js";
import { repairPaths } from "./InventionRepairLeafStart.js";
import { rebuildReasonOf } from "./InventionReverifySubmission.js";
import {
  cut,
  messageOf,
  OUTPUT_LIMIT,
  type RunResult,
} from "./InventionRunStart.js";

const OPERATION = "repair_invention";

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

/** Why the repair did not hold: the first rebuilt node that failed, or the target when IA did not rebuild it. */
const rebuildVerdict = (
  nodeId: string,
  result: InventionResult,
): string | null => {
  const rows = result.rebuilt ?? [];
  const reasons = result.limitations ?? [];
  if (rows.some((row) => row.node_id === nodeId && row.passed)) return null;
  const failed = rows.find((row) => !row.passed);
  if (failed !== undefined) {
    const reason = rebuildReasonOf(failed.node_id, reasons);
    return `Node ${failed.node_id} failed its own tests after the change: ${reason ?? "no reason was given."}`;
  }
  const reason = rebuildReasonOf(nodeId, reasons);
  return `The failing command still fails: ${reason ?? "IA did not rebuild it."}`;
};

/** The green run and the record: rebuild the closure through reverify; why the repair did not hold, or null. */
const recordRepair = async (
  state: RepairState,
  rules: Enforced,
): Promise<string | null> => {
  const { context, ports, run, target } = state;
  const request = rebuildRequest(state, rules.ledger);
  if (!request.ok) return messageOf(request.error);
  const rebuilt = await ports.reverify(context, request.value, run.signal);
  if (!rebuilt.ok)
    return `The rebuild was refused: ${messageOf(rebuilt.error)}`;
  return rebuildVerdict(target.node_id, rebuilt.value);
};

/**
 * Judge one builder run on a failing node. The file rules are put in force first, whatever the
 * builder did. Then the builder's own failure decides, and with no changed suspect the run
 * changed nothing. Each changed suspect must pass its old tests on the new source and fail its
 * new tests on the old; then the closure is rebuilt through reverify, and the repair holds when
 * the failing node passes. A restore that fails halts: IA could not put the files back.
 */
export const judgeRepair = async (
  state: RepairState,
  ran: RunResult,
): Promise<Judged> => {
  const own = builderFailure(ran);
  const rules = await enforce(state);
  if ("failed" in rules) return rules;
  const { changed: suspects, restored, removed } = rules;
  if (own !== null) return { failed: own, ...NO_LISTS, restored, removed };
  if (suspects.length === 0) {
    // A clean run that changed nothing is the builder's answer; no further run is paid for.
    const idle = restored.length === 0 && removed.length === 0;
    const failed = `The builder changed no listed file.\n${lastWords(ran)}`;
    return {
      failed: failed.trimEnd(),
      ...(idle && { halt: true as const }),
      ...NO_LISTS,
      restored,
      removed,
    };
  }
  const { snapshotFiles } = state.context.probe;
  if (snapshotFiles === undefined)
    return halted(
      "This IA cannot snapshot files, so it cannot check a change.",
      restored,
      removed,
    );
  const second = await snapshotFiles(
    state.target.workspace,
    [...repairPaths(state.target), ...rules.created],
    OPERATION,
  );
  if (!second.ok)
    return halted(
      `IA could not remember the changed files: ${messageOf(second.error)}`,
      restored,
      removed,
    );
  beforeChecks(state.snapshot, second.value, rules.created, () =>
    attemptTests(state, rules.ledger),
  );
  const untested: string[] = [];
  for (const suspect of suspects) {
    const checked = await checkSuspect(state, suspect, rules, second.value);
    if (checked.untested) untested.push(suspect.node_id);
    if (checked.failed !== null)
      return {
        failed: checked.failed,
        ...(checked.halt === true && { halt: true as const }),
        ...NO_LISTS,
        restored,
        removed,
      };
  }
  const failed = await recordRepair(state, rules);
  if (failed !== null) return { failed, ...NO_LISTS, restored, removed };
  return {
    failed: null,
    changed: suspects.map((suspect) => suspect.node_id),
    testsAdded: testsAddedOf(suspects, rules),
    untested,
    restored,
    removed,
  };
};
