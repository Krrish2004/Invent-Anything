import { spawn } from "node:child_process";

import { err, ok, type Result } from "../domain/result.js";

/** The process side of `invention-image`: one run of the compiler that builds a user program. */

/** Characters kept of what the compiler printed on stderr. */
const STDERR_KEPT = 1500;

/** One compiler run, ready to start. */
interface CompilerInvocation {
  /** The compiler, which links too: a program name or a path. */
  readonly cc: string;
  /** Its arguments, as `programArgv` gave them. */
  readonly args: readonly string[];
  /** The folder it runs in. */
  readonly cwd: string;
  readonly timeoutMs: number;
  /** Stops the compiler when aborted. */
  readonly signal?: AbortSignal | undefined;
}

/** What one compiler run did. */
interface CompilerRun {
  /** The exit status; null when a signal ended the compiler. */
  readonly status: number | null;
  /** Why the caller's limits stopped the compiler (the time limit, a cancelled command), or null. */
  readonly stopped: "time" | "cancel" | null;
  /** The end of what it printed on stderr. */
  readonly stderr: string;
}

/** SIGKILL the process group the compiler leads, so nothing it started outlives the run. */
const killGroup = (pid: number | undefined): void => {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
};

/**
 * Run the compiler once, with no shell. The program is the one the caller names: this file writes
 * no compiler name. Its stdout is read and dropped, and the last 1500 characters of its stderr are
 * kept. The compiler leads its own process group, and the whole group is killed at the time limit,
 * when `signal` is aborted, and once more when the compiler has exited, so nothing it started (a
 * compiler pass, the linker) is left running or holds the pipes. The error is a compiler that
 * cannot be started; every other ending is a `CompilerRun`. Rejects only when Node refuses the
 * command outright, as for an argument that holds a NUL byte.
 */
export const runCompiler = (
  invocation: CompilerInvocation,
): Promise<Result<CompilerRun, string>> =>
  new Promise((settle) => {
    const { cc, signal } = invocation;
    const child = spawn(cc, invocation.args, {
      cwd: invocation.cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stopped: CompilerRun["stopped"] = null;
    let timer: NodeJS.Timeout | undefined;
    const stop = (why: "time" | "cancel"): void => {
      stopped ??= why;
      killGroup(child.pid);
    };
    const onAbort = (): void => stop("cancel");
    // A full pipe would block the compiler, so what it prints on stdout is read and dropped.
    child.stdout.on("data", () => undefined);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_KEPT);
    });
    child.once("spawn", () => {
      // The limit starts once the compiler runs, so a program that cannot start leaves no timer.
      timer = setTimeout(() => stop("time"), invocation.timeoutMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
    });
    child.once("error", (error) => {
      settle(err(`cannot start the compiler ${cc}: ${error.message}`));
    });
    child.once("exit", () => {
      // The compiler is gone: the limit is off, and what it left behind must not hold the pipes.
      clearTimeout(timer);
      killGroup(child.pid);
    });
    child.once("close", (status) => {
      signal?.removeEventListener("abort", onAbort);
      settle(ok({ status, stopped, stderr }));
    });
  });
