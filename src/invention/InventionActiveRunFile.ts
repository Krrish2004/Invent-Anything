import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  activeRunSchema,
  type ActiveRun,
} from "../domain/invention/inventionRunOwners.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";
import {
  PROCESS_CLEANUP_VERIFICATION_GRACE_MS,
  PROCESS_CLEANUP_VERIFICATION_INTERVAL_MS,
  processIdentityHasExited,
} from "../process/ProcessLifecycle.js";
import {
  observeProcessStartIdentityExit,
  readProcessOwnershipFacts,
  signalProcessWithStartIdentity,
  systemProcessOwnershipHost,
} from "../process/ProcessOwnershipObservation.js";
import { readRunTokenCarriers } from "../process/ProcessRunTokenObservations.js";

const RECORD_ENDING = ".json";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

const activeDirectory = (workspace: string): string =>
  join(workspace, ".ia", "active");

/** True for a run id of the record schema; only such an id names a record file or is searched for. */
const isRunId = (runId: string): boolean =>
  activeRunSchema.shape.run_id.safeParse(runId).success;

/**
 * Record a run that starts now as `.ia/active/<run_id>.json`, written whole or not at all. Only
 * a workspace that has `.ia/` is recorded, so a sandbox or a bare folder gets no stray files. A
 * record that cannot be written is passed over: a run must never fail for its record.
 */
export const noteInventionActiveRun = async (
  workspace: string,
  run: ActiveRun,
): Promise<void> => {
  try {
    const record = activeRunSchema.parse(run);
    await stat(join(workspace, ".ia"));
    const directory = activeDirectory(workspace);
    const path = join(directory, `${record.run_id}${RECORD_ENDING}`);
    const text = `${JSON.stringify(record)}\n`;
    await mkdir(directory, { recursive: true });
    await writeFileAtomic(path, text, { encoding: "utf8", fsync: false });
  } catch {
    // The record only serves recovery after a crash; the run goes on without it.
  }
};

/** Recovery must distinguish a failed removal from a settled run. */
export const clearInventionActiveRun = async (
  workspace: string,
  runId: string,
): Promise<void> => {
  if (!isRunId(runId)) return;
  const path = join(activeDirectory(workspace), `${runId}${RECORD_ENDING}`);
  await rm(path, { force: true });
};

/** A record removed during the scan is gone. Other read failures leave coverage unknown. */
const readRecord = async (
  directory: string,
  name: string,
): Promise<ActiveRun | undefined> => {
  try {
    const json = safeParseJson(await readFile(join(directory, name), "utf8"));
    if (!json.ok) return undefined;
    const run = activeRunSchema.safeParse(json.value);
    return run.success && `${run.data.run_id}${RECORD_ENDING}` === name
      ? run.data
      : undefined;
  } catch (cause) {
    if (errorCode(cause) === "ENOENT") return undefined;
    throw cause;
  }
};

/** Reads every record of `.ia/active`, in file name order; a missing folder is `[]`, and a file that is no record is passed over. */
export const readInventionActiveRuns = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly ActiveRun[], AnalysisError>> => {
  const directory = activeDirectory(workspace);
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (cause: unknown) {
    const code = errorCode(cause);
    if (code === "ENOENT") return ok([]);
    return refuse(operation, `Cannot read active runs ${directory}: ${code}`);
  }
  const runs: ActiveRun[] = [];
  for (const name of names.toSorted()) {
    if (!name.endsWith(RECORD_ENDING)) continue;
    if (!isRunId(name.slice(0, -RECORD_ENDING.length))) continue;
    try {
      const run = await readRecord(directory, name);
      if (run !== undefined) runs.push(run);
    } catch (cause) {
      const path = join(directory, name);
      return refuse(
        operation,
        `Cannot read active run ${path}: ${errorCode(cause)}`,
      );
    }
  }
  return ok(runs);
};

/** Delivery alone does not prove that the process has exited. */
const awaitExit = async (pending: Map<number, string>): Promise<void> => {
  const deadline = performance.now() + PROCESS_CLEANUP_VERIFICATION_GRACE_MS;
  while (pending.size > 0) {
    for (const [pid, identity] of pending) {
      const state = await observeProcessStartIdentityExit(pid, identity);
      if (state === "exited") pending.delete(pid);
    }
    if (pending.size === 0) return;
    if (performance.now() >= deadline)
      throw new Error("Could not verify that the interrupted run ended.");
    await delay(PROCESS_CLEANUP_VERIFICATION_INTERVAL_MS);
  }
};

/**
 * Recover only Linux processes whose token was read between matching identities.
 * Signal individual processes after one more identity check. Uncertain cleanup
 * rejects so the caller retains the record for a later attempt.
 */
export const endRunProcesses = async (runId: string): Promise<number> => {
  if (process.platform !== "linux" || !isRunId(runId)) return 0;
  const host = systemProcessOwnershipHost;
  const carriers = await readRunTokenCarriers(host, runId);
  if (carriers.length === 0) return 0;
  if (carriers.some(({ pid }) => pid === process.pid))
    throw new Error("Cannot recover the current process's own run.");
  const facts = await readProcessOwnershipFacts(carriers, host);
  const pending = new Map<number, string>();
  for (const fact of facts) {
    const { identityAfter, token } = fact;
    if (processIdentityHasExited(identityAfter)) continue;
    if (
      fact.state !== "same-generation" ||
      identityAfter.state !== "readable" ||
      token.state !== "readable" ||
      token.runId !== runId
    )
      throw new Error("Could not confirm the interrupted process identity.");
    const { pid } = fact.process;
    const sent = await signalProcessWithStartIdentity(
      pid,
      identityAfter.identity,
      "SIGKILL",
    );
    if (sent === "unverified")
      throw new Error("Could not confirm interrupted process cleanup.");
    if (sent === "signaled") pending.set(pid, identityAfter.identity);
  }
  const ended = pending.size;
  await awaitExit(pending);
  if ((await readRunTokenCarriers(host, runId)).length > 0)
    throw new Error("An interrupted run still has live processes.");
  return ended;
};

/** True when `.ia/stop` exists: the operator asks IA to start no more work in this workspace. */
export const inventionStopRequested = async (
  workspace: string,
): Promise<boolean> => {
  try {
    await stat(join(workspace, ".ia", "stop"));
    return true;
  } catch {
    return false;
  }
};
