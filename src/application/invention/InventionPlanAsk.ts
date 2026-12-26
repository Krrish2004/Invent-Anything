import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { runFaultOfRun } from "./InventionRunFaults.js";
import {
  couldNotStart,
  cut,
  messageOf,
  type RunResult,
} from "./InventionRunStart.js";

const OPERATION = "plan_invention";

/** Which planner run to make: where, on which node and brief, with which command. */
export interface PlannerRun {
  readonly workspace: string;
  readonly nodeId: string;
  readonly briefPath: string;
  readonly command: readonly string[];
  readonly timeoutMs: number;
  /** True when `command` is a preset planner, which writes a cost once claude answered. */
  readonly preset: boolean;
}

/** One planner run: its answer or why it failed, the spend so far, and why it could not start. */
export interface Asked {
  readonly answer: Result<string, string>;
  readonly spend: InventionSpend | undefined;
  readonly notStarted?: string;
  readonly fault?: RunFault;
}

const verdictOf = (run: RunResult): string | null => {
  if (!run.ok) return `The planner could not run: ${messageOf(run.error)}`;
  const { exit_code, timed_out, output_tail } = run.value;
  const tail = cut(output_tail);
  if (timed_out) return `The planner timed out.\n${tail}`.trimEnd();
  return exit_code === 0
    ? null
    : `The planner exited with ${exit_code}.\n${tail}`.trimEnd();
};

/**
 * Run the planner once on the brief and add its cost to `spent`. The answer is the long-answer
 * file if it wrote one, else the output tail.
 */
export const askPlanner = async (
  context: InventionServiceContext,
  at: PlannerRun,
  spent: InventionSpend | undefined,
  signal?: AbortSignal,
): Promise<Asked> => {
  const { workspace, nodeId } = at;
  const briefId = `plan-${nodeId}`;
  const run = await context.probe.runTest(
    workspace,
    [...at.command, at.briefPath],
    at.timeoutMs,
    signal,
  );
  const taken = await context.store.takeRunCost?.(
    workspace,
    briefId,
    OPERATION,
  );
  const cost = taken?.ok === true ? taken.value : null;
  const spend = cost === null ? spent : addSpend(spent, cost);
  const failed = verdictOf(run);
  const fault = await runFaultOfRun(
    context,
    { workspace, briefId, operation: OPERATION },
    run,
  );
  if (fault !== undefined)
    return { answer: { ok: false, error: failed ?? "" }, spend, fault };
  const notStarted = couldNotStart(run, {
    preset: at.preset,
    // A store that keeps no costs cannot say claude never answered.
    costed: cost !== null || taken === undefined,
  });
  if (notStarted !== undefined)
    return {
      answer: { ok: false, error: failed ?? "" },
      spend,
      notStarted,
    };
  if (failed !== null || !run.ok)
    return { answer: { ok: false, error: failed ?? "" }, spend };
  const file = await context.store.takePlanAnswer?.(
    workspace,
    nodeId,
    OPERATION,
  );
  const text = file?.ok === true ? file.value : null;
  return { answer: { ok: true, value: text ?? run.value.output_tail }, spend };
};
