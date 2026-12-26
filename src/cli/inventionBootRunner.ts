import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import {
  BOOT_FRAME_ACK,
  type BootExit,
} from "../domain/invention/inventionBootRun.js";
import type { SymbolTable } from "../domain/invention/inventionBootSymbols.js";
import { err, ok, type Result } from "../domain/result.js";
import { watchBootLog } from "./inventionBootFiles.js";
import { hangSnapshot } from "./inventionBootHang.js";
import {
  frameHandshake,
  type BootFrames,
  type FrameTally,
} from "./inventionBootRunnerFrames.js";
import {
  guestSession,
  type BootGuest,
  type GuestTally,
} from "./inventionBootRunnerGuest.js";

/** The process side of `invention-boot`: one QEMU run with its serial port on the pipes of the harness. */

/** Characters of serial output one run may print (1 MiB); a kernel that prints more is looping. */
export const BOOT_SERIAL_LIMIT = 1024 * 1024;
/** Characters kept of what QEMU itself printed on stderr. */
const STDERR_KEPT = 2000;
/** How long the pipes of a QEMU that has exited may stay open before the run ends anyway. */
const PIPE_DRAIN_MS = 1000;
const CANCELLED = "the run was cancelled";
const SERIAL_OVERFLOW = `the kernel printed more than ${BOOT_SERIAL_LIMIT} characters of serial output, so QEMU was stopped`;

/** One QEMU run, ready to start. Relative paths are read from the current directory, where QEMU runs too. */
export interface BootInvocation extends BootFrames {
  /** The emulator binary. */
  readonly qemu: string;
  /** Its arguments, as `bootQemuArgs` gave them. */
  readonly args: readonly string[];
  /** The debug log named in the arguments, or null. */
  readonly debugLog: string | null;
  readonly timeoutMs: number;
  readonly guest?: BootGuest | undefined;
  readonly symbols?:
    | ((signal: AbortSignal) => Promise<SymbolTable | undefined>)
    | undefined;
  /** The size limit of the debug log in bytes; 16 MiB when left out. */
  readonly maxLogBytes?: number | undefined;
  /** Stops QEMU when aborted. */
  readonly signal?: AbortSignal | undefined;
}

/** What one QEMU run did, as the harness saw it. */
export interface BootRun extends FrameTally {
  readonly exit: BootExit;
  /** Why the harness stopped QEMU for another reason than the time limit, or null. */
  readonly stopped: string | null;
  /** The serial output, decoded as UTF-8. */
  readonly serial: string;
  /** The end of what QEMU itself printed on stderr. */
  readonly stderr: string;
  readonly hang: readonly string[];
  readonly guest?: GuestTally;
}

/** SIGKILL the process group QEMU leads, so nothing it started outlives the run. */
const killGroup = (pid: number | undefined): void => {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group is already gone.
  }
};

const snapshot = async (
  invocation: BootInvocation,
  signal: AbortSignal,
): Promise<string[]> => {
  if (invocation.monitorSocket === null) return [];
  const symbols = await invocation.symbols?.(signal);
  return hangSnapshot(invocation.monitorSocket, { symbols, signal });
};

/**
 * Run QEMU once, with no shell, in the current directory. Its stdout is the serial output of the
 * kernel: it is collected, and each `FRAME <name>` line in it is answered (`frameHandshake`) and
 * acknowledged with a newline on QEMU's stdin. QEMU leads its own process group, and the whole
 * group is killed at the time limit, when the serial output or the debug log passes its limit, when
 * `signal` is aborted, and once more when the run ends, so nothing QEMU started is left running.
 * The error is a QEMU that cannot be started; every other ending is a `BootRun`. Rejects only when
 * Node refuses the command outright, as for an argument that holds a NUL byte.
 */
export const runBootQemu = (
  invocation: BootInvocation,
): Promise<Result<BootRun, string>> => {
  const child = spawn(invocation.qemu, invocation.args, {
    cwd: process.cwd(),
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return observeBoot(child, invocation);
};

const observeBoot = (
  child: ChildProcessWithoutNullStreams,
  invocation: BootInvocation,
): Promise<Result<BootRun, string>> =>
  new Promise((resolve) => {
    const { signal } = invocation;
    const ended = new AbortController();
    const diagnostic = new AbortController();
    const write = (text: string): void => {
      if (child.stdin.writable && !ended.signal.aborted)
        child.stdin.write(text);
    };
    const handshake = frameHandshake(invocation, ended.signal, () =>
      write(BOOT_FRAME_ACK),
    );
    const session =
      invocation.guest === undefined
        ? undefined
        : guestSession(invocation.guest, write);
    // One decoder for the whole run, so a character cut by a chunk is not broken.
    const decoder = new TextDecoder();
    let serial = "";
    let stderr = "";
    let exit: BootExit = { status: null, signal: null, timedOut: false };
    let stopped: string | null = null;
    let hang: readonly string[] = [];
    let exited = false;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let watch: NodeJS.Timeout | undefined;
    let drain: NodeJS.Timeout | undefined;
    const stop = (reason: string | null): void => {
      if (ended.signal.aborted) return;
      stopped = reason;
      ended.abort();
      diagnostic.abort();
      if (!exited) killGroup(child.pid);
    };
    const onAbort = (): void => {
      stop(CANCELLED);
      if (settled && stopped === null) stopped = CANCELLED;
    };
    const atLimit = (): void => {
      exit = { ...exit, timedOut: true };
      const diagnosed = (lines: readonly string[]): void => {
        if (exited || ended.signal.aborted) return;
        hang = lines;
        stop(null);
      };
      void snapshot(invocation, diagnostic.signal).then(diagnosed, () =>
        diagnosed([]),
      );
    };
    const conclude = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(drain);
      clearInterval(watch);
      // A capture still waiting for the monitor ends here, and so does anything QEMU left running.
      ended.abort();
      diagnostic.abort();
      killGroup(child.pid);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      serial += decoder.decode();
      const guest = session?.finish();
      const done = (tally: FrameTally): void =>
        resolve(
          ok({
            exit,
            stopped,
            serial,
            stderr,
            hang,
            ...tally,
            ...(guest !== undefined && { guest }),
          }),
        );
      void handshake
        .finish()
        .then(done, (cause: unknown) => resolve(err(String(cause))))
        .finally(() => signal?.removeEventListener("abort", onAbort));
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (serial.length > BOOT_SERIAL_LIMIT) return;
      const text = decoder.decode(chunk, { stream: true });
      serial += text;
      if (serial.length > BOOT_SERIAL_LIMIT) stop(SERIAL_OVERFLOW);
      else if (!ended.signal.aborted) {
        handshake.feed(text);
        if (session?.feed(text) && !exit.timedOut) stop(null);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_KEPT);
    });
    // QEMU may exit without reading its stdin; the closed pipe is not an error here.
    child.stdin.on("error", () => undefined);
    child.once("spawn", () => {
      // The limits start once QEMU runs, so a binary that cannot start leaves no timer.
      timer = setTimeout(atLimit, invocation.timeoutMs);
      watch = watchBootLog(invocation, (reason) => {
        // A poll still under way when QEMU exits must not turn that exit into an overflow.
        if (!exited) stop(reason);
      });
      if (signal?.aborted) onAbort();
      else {
        signal?.addEventListener("abort", onAbort, { once: true });
        session?.feed("");
      }
    });
    child.once("error", (error) => {
      settled = true;
      resolve(err(`cannot start ${invocation.qemu}: ${error.message}`));
    });
    child.once("exit", (status, killedBy) => {
      exited = true;
      diagnostic.abort();
      exit = { ...exit, status, signal: killedBy };
      // QEMU is gone, so neither the time limit nor the log limit can be what ends it.
      clearTimeout(timer);
      clearInterval(watch);
      // A process QEMU left behind may hold the pipes open; the run does not wait for it.
      drain = setTimeout(conclude, PIPE_DRAIN_MS);
    });
    child.once("close", conclude);
  });
