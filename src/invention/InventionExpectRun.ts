import { spawn } from "node:child_process";

import { createExpectation } from "../domain/invention/inventionExpect.js";

const KILL_GRACE_MS = 2000;
const POLL_MS = 25;
const PIPE_DRAIN_MS = 200;

export interface ExpectRunOptions {
  readonly pattern: string;
  readonly timeoutMs: number;
  readonly cwd: string;
  readonly signal?: AbortSignal;
}

export interface ExpectRunResult {
  readonly matched: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly tail: string;
  readonly durationMs: number;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const groupAlive = (pgid: number): boolean => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const signalGroup = (pgid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pgid, signal);
  } catch {
    // The group is already gone.
  }
};

/** SIGTERM the whole process group, SIGKILL after 2 s, and wait until it is gone. */
const killGroup = async (pgid: number): Promise<void> => {
  if (!groupAlive(pgid)) return;
  signalGroup(pgid, "SIGTERM");
  const deadline = Date.now() + KILL_GRACE_MS;
  while (groupAlive(pgid) && Date.now() < deadline) await sleep(POLL_MS);
  if (!groupAlive(pgid)) return;
  signalGroup(pgid, "SIGKILL");
  for (let i = 0; i < 100 && groupAlive(pgid); i += 1) await sleep(POLL_MS);
};

/**
 * Run `command` (no shell) until its combined stdout and stderr match the
 * pattern, the timeout passes, or it exits. The whole process group is killed
 * before this resolves, so no orphan survives.
 */
export const runExpecting = async (
  command: readonly string[],
  options: ExpectRunOptions,
): Promise<ExpectRunResult> => {
  const started = Date.now();
  const finish = (
    fields: Omit<ExpectRunResult, "durationMs">,
  ): ExpectRunResult => ({ ...fields, durationMs: Date.now() - started });
  const compiled = createExpectation(options.pattern);
  const [executable, ...args] = command;
  if (!compiled.ok || executable === undefined)
    return finish({
      matched: false,
      exitCode: null,
      timedOut: false,
      tail: compiled.ok ? "No command was given." : compiled.error,
    });
  const expectation = compiled.value;
  const child = spawn(executable, args, {
    cwd: options.cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pgid = child.pid;
  return await new Promise<ExpectRunResult>((resolve) => {
    let settled = false;
    let timedOut = false;
    let exitCode: number | null = null;
    let spawnError = "";
    const conclude = (stop: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      const done = () =>
        resolve(
          finish({
            matched: expectation.matched,
            exitCode,
            timedOut: timedOut && !expectation.matched,
            tail: spawnError + expectation.tail(),
          }),
        );
      if (pgid === undefined || !stop) return done();
      void killGroup(pgid).then(done, done);
    };
    const onData = (chunk: Buffer) => {
      if (expectation.feed(chunk.toString("utf8"))) conclude(true);
    };
    const onAbort = () => conclude(true);
    const timer = setTimeout(() => {
      timedOut = true;
      conclude(true);
    }, options.timeoutMs);
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (error) => {
      spawnError = `${error.message}\n`;
      conclude(false);
    });
    child.on("exit", (code) => {
      exitCode = code;
      // Let buffered output arrive, then reap any grandchildren left behind.
      setTimeout(() => conclude(true), PIPE_DRAIN_MS);
    });
    child.on("close", () => conclude(true));
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener("abort", onAbort, { once: true });
  });
};
