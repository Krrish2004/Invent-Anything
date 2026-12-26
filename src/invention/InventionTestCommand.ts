import { randomUUID } from "node:crypto";

import type { InventionTestRun } from "../domain/invention/inventionResults.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { testNotRunIssue } from "../domain/invention/inventionDecisionFault.js";
import { activeRunOf } from "../domain/invention/inventionRunOwners.js";
import { err, ok, type Result } from "../domain/result.js";
import { HOST_SPAWN_CAPACITY_CODES } from "../process/ExecFileOutput.js";
import {
  OwnedCommandFailure,
  runOwnedCommand,
} from "../process/OwnedCommand.js";
import {
  clearInventionActiveRun,
  noteInventionActiveRun,
} from "./InventionActiveRunFile.js";
import { currentProcessOwner } from "./InventionProcessOwner.js";

const OPERATION = "submit_invention_build";
const RETAINED_BYTES_PER_STREAM = 256 * 1024;
const TAIL_CHARACTERS = 4000;

type Snapshot = Awaited<ReturnType<typeof runOwnedCommand>>;
type Outcome = Pick<
  InventionTestRun,
  "exit_code" | "timed_out" | "output_tail"
>;

const tailOf = (
  snapshot: Pick<Snapshot, "stdout" | "stderr"> | null,
): string =>
  snapshot === null
    ? ""
    : (snapshot.stdout.text + snapshot.stderr.text).slice(-TAIL_CHARACTERS);

const hostShort = {
  path: ["workspace"],
  reason: "invalid_value",
  observed: { fault: "host_short" },
} as const;

const capacityError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string" &&
  HOST_SPAWN_CAPACITY_CODES.has(error.code);

const refusal = (
  executable: string,
  reason: string,
  failure?: unknown,
): AnalysisInputError => {
  const causes = [
    failure,
    failure instanceof Error ? failure.cause : undefined,
    failure instanceof OwnedCommandFailure ? failure.processError : undefined,
  ];
  const short = causes.some(capacityError);
  return new AnalysisInputError(
    OPERATION,
    {
      cause: failure,
      conformsToInputContract: short,
      userMessage: `The test command "${executable}" did not run: ${reason}.`,
    },
    [short ? hostShort : testNotRunIssue],
  );
};

const failureOutcome = (
  executable: string,
  failure: unknown,
): Result<Outcome, AnalysisError> => {
  if (!(failure instanceof OwnedCommandFailure))
    return err(
      refusal(
        executable,
        failure instanceof Error ? failure.message : String(failure),
        failure,
      ),
    );
  if (failure.reason === "cancelled")
    return err(new AnalysisCancelledError(OPERATION, { cause: failure }));
  if (failure.reason === "timeout")
    return ok({
      exit_code: null,
      timed_out: true,
      output_tail: tailOf(failure.snapshot),
    });
  return err(
    refusal(executable, `${failure.reason}: ${failure.message}`, failure),
  );
};

/** Only failed stops remain here. A live MCP server must retry with the original supervisor. */
const pending = new Map<
  string,
  { workspace: string; failure: OwnedCommandFailure }
>();

const cleanupError = (failure: OwnedCommandFailure): AnalysisError => {
  const reason = failure.cleanupFailure ?? "Command cleanup is incomplete.";
  const options = {
    cause: failure,
    cleanup: { reason, resources: failure.resources },
    userMessage: `Test command cleanup is incomplete: ${reason}`,
  };
  return failure.reason === "cancelled" || failure.cancellation !== undefined
    ? new AnalysisCancelledError(OPERATION, options)
    : new AnalysisInputError(OPERATION, {
        ...options,
        conformsToInputContract: true,
      });
};

const clearSettled = (workspace: string, id: string) =>
  clearInventionActiveRun(workspace, id).catch(() => undefined);

const retryCleanup = async (
  workspace: string,
): Promise<AnalysisError | undefined> => {
  for (const [id, retained] of pending) {
    if (retained.workspace !== workspace) continue;
    const { failure } = retained;
    const stopped = await failure.cleanupOwner?.stop().catch(() => undefined);
    if (stopped === undefined || stopped.status === "incomplete")
      return cleanupError(failure);
    pending.delete(id);
    await clearSettled(workspace, id);
  }
  return undefined;
};

const runTracked = async (
  workspace: string,
  command: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Result<InventionTestRun, AnalysisError>> => {
  const [executable = "", ...rest] = command;
  if (executable === "") return err(refusal("", "the command is empty"));
  const blocked = await retryCleanup(workspace);
  if (blocked !== undefined) return err(blocked);
  const runId = randomUUID();
  const owner = await currentProcessOwner();
  await noteInventionActiveRun(
    workspace,
    activeRunOf(runId, command, owner, new Date().toISOString()),
  );
  const started = performance.now();
  const finish = (outcome: Outcome): Result<InventionTestRun, AnalysisError> =>
    ok({ ...outcome, duration_ms: Math.round(performance.now() - started) });
  try {
    const snapshot = await runOwnedCommand(
      {
        command: executable,
        arguments: rest,
        cwd: workspace,
        runId,
        expectedCommand: null,
        sweepTokenOwnedProcesses: true,
      },
      {
        timeoutMs,
        diagnosticBytes: {
          stdout: RETAINED_BYTES_PER_STREAM,
          stderr: RETAINED_BYTES_PER_STREAM,
        },
        acceptNonZeroExit: true,
      },
      signal === undefined ? {} : { signal },
    );
    return finish({
      exit_code: snapshot.exitCode ?? null,
      timed_out: false,
      output_tail: tailOf(snapshot),
    });
  } catch (failure) {
    if (
      failure instanceof OwnedCommandFailure &&
      failure.cleanupOwner !== undefined
    ) {
      pending.set(runId, { workspace, failure });
      return err(cleanupError(failure));
    }
    const outcome = failureOutcome(executable, failure);
    return outcome.ok ? finish(outcome.value) : outcome;
  } finally {
    if (!pending.has(runId)) await clearSettled(workspace, runId);
  }
};

/** Report cancellation even when it arrived while removing the settled run record. */
export const runInventionTest = async (
  workspace: string,
  command: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Result<InventionTestRun, AnalysisError>> => {
  const run = await runTracked(workspace, command, timeoutMs, signal);
  return run.ok && signal?.aborted === true
    ? err(new AnalysisCancelledError(OPERATION, { cause: signal.reason }))
    : run;
};
