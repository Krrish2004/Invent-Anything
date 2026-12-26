import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { processOwnerSchema } from "../domain/invention/inventionRunOwners.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";
import { currentProcessOwner, isOwnerAlive } from "./InventionProcessOwner.js";

const RETRY_MS = 25;
const DEFAULT_TIMEOUT_MS = 30_000;

/** Timing options for acquiring the ledger lock. */
export interface LedgerLockOptions {
  readonly timeoutMs?: number;
  /** Accepted for compatibility. Elapsed time never grants permission to break a lock. */
  readonly staleMs?: number;
}

const errorCode = (cause: unknown): unknown =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? cause.code
    : undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A marker or lock in this workspace prevents the requested write. */
export const workspaceLocked = (operation: string, userMessage: string) =>
  err(
    new AnalysisInputError(
      operation,
      { userMessage, conformsToInputContract: true },
      [
        {
          path: ["workspace"],
          reason: "invalid_value",
          observed: { fault: "ledger_locked" },
        },
      ],
    ),
  );

const lockSchema = processOwnerSchema.strip().partial({ started: true });

const release = async (path: string, held: string): Promise<void> => {
  try {
    if ((await readFile(path, "utf8")) === held) await unlink(path);
  } catch (cause) {
    if (errorCode(cause) !== "ENOENT") throw cause;
  }
};

/** Serialize recovery so two waiters cannot both check the old lock and unlink its successor. */
const recoverLock = async (path: string): Promise<number | undefined> => {
  try {
    const content = await readFile(path, "utf8");
    const json = safeParseJson(content);
    if (!json.ok) return undefined;
    const holder = lockSchema.safeParse(json.value);
    if (!holder.success) return undefined;
    const { pid, started } = holder.data;
    if (started === undefined || (await isOwnerAlive({ pid, started })))
      return pid;
    const recovering = `${path}.recovering`;
    await link(path, recovering);
    try {
      await release(path, content);
    } finally {
      await unlink(recovering);
    }
    return undefined;
  } catch (cause) {
    const code = errorCode(cause);
    if (code === "ENOENT" || code === "EEXIST") return undefined;
    throw cause;
  }
};

/** Publish a complete owner record without replacing an existing lock or stage. */
export const linkIfFree = async (
  draft: string,
  path: string,
): Promise<boolean> => {
  try {
    await link(draft, path);
    return true;
  } catch (cause) {
    if (errorCode(cause) === "EEXIST") return false;
    throw cause;
  }
};

interface Lock {
  readonly name: "lock" | "red.lock";
  readonly timeoutMs: number;
}

const withLock = async <T>(
  workspace: string,
  operation: string,
  task: () => Promise<T>,
  lock: Lock,
): Promise<Result<T, AnalysisError>> => {
  const path = join(workspace, ".ia", lock.name);
  await mkdir(join(workspace, ".ia"), { recursive: true });
  const deadline = Date.now() + lock.timeoutMs;
  const id = randomUUID();
  const draft = `${path}.${id}.tmp`;
  const owner = await currentProcessOwner();
  const held = JSON.stringify({ ...owner, at: Date.now(), id });
  await writeFile(draft, held, { flag: "wx" });
  try {
    while (!(await linkIfFree(draft, path))) {
      const holder = await recoverLock(path);
      if (Date.now() >= deadline) {
        const kind = lock.name === "lock" ? "ledger" : "stage";
        return workspaceLocked(
          operation,
          `Timed out waiting for the ${kind} lock ${path} held by pid ${holder ?? "unknown"}.`,
        );
      }
      await sleep(RETRY_MS);
    }
    try {
      return ok(await task());
    } finally {
      await release(path, held);
    }
  } finally {
    await rm(draft, { force: true });
  }
};

/** Runs the task while holding the workspace ledger lock. */
export const withLedgerLock = <T>(
  workspace: string,
  operation: string,
  task: () => Promise<T>,
  options: LedgerLockOptions = {},
): Promise<Result<T, AnalysisError>> =>
  withLock(workspace, operation, task, {
    name: "lock",
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

/** Ledger reads can already hold the ledger lock. Only serialize backup and restore here. */
export const withStageLock = async <T>(
  workspace: string,
  operation: string,
  task: () => Promise<Result<T, AnalysisError>>,
): Promise<Result<T, AnalysisError>> => {
  const held = await withLock(workspace, operation, task, {
    name: "red.lock",
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });
  return held.ok ? held.value : held;
};
