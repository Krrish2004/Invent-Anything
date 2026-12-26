import type { RepairTarget } from "../../domain/invention/inventionRepairRequests.js";
import { err, ok, type Result } from "../../domain/result.js";
import { completedTestExit } from "./InventionBuildVerdict.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { messageOf } from "./InventionRunStart.js";

/** Only a completed test command can establish a failure or a pass. */
export const runRepairTest = async (
  context: InventionServiceContext,
  at: Pick<RepairTarget, "workspace" | "timeout_ms">,
  command: readonly string[],
  signal?: AbortSignal,
): Promise<Result<{ passed: boolean; output: string }, string>> => {
  const cancelled = () => signal?.aborted === true;
  const stopped = "The test run was cancelled.";
  if (cancelled()) return err(stopped);
  const run = await context.probe.runTest(
    at.workspace,
    command,
    at.timeout_ms,
    signal,
  );
  if (cancelled()) return err(stopped);
  if (!run.ok) return err(messageOf(run.error));
  const exit = completedTestExit(run.value);
  if (!exit.ok) return exit;
  return ok({ passed: exit.value === 0, output: run.value.output_tail });
};
