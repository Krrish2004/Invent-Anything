import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

import type { DiffRun } from "../domain/invention/inventionDiff.js";

/** A subject or oracle that could not be started at all (not a mismatch). */
export class DiffSpawnError extends Error {}

/**
 * The most stdout one run may print, in bytes (8 MiB). A run that prints more is killed and counted
 * as timed out. That is deliberate: `compareRuns` then reports a mismatch even when the oracle
 * overflows in the same way (two endless outputs must never count as a match), and `invention-fuzz`
 * takes it for a timeout and does not try to reduce it.
 */
export const DIFF_STDOUT_LIMIT = 8 * 1024 * 1024;

export interface DiffInvocation {
  readonly argv: readonly string[];
  readonly role: "subject" | "oracle";
  readonly file: string;
  readonly stdin: boolean;
  readonly timeoutMs: number;
  /** The stdout limit of this run in bytes, a whole number from 0 up (less counts as 0); DIFF_STDOUT_LIMIT when left out. */
  readonly maxStdoutBytes?: number;
}

/**
 * Run one command with no shell: the file path appended, or its content on stdin. Never rejects
 * except DiffSpawnError. A run that passes the time limit, or prints even one byte more stdout than
 * its limit, is killed with SIGKILL and resolves with `timedOut: true` and `code: null`; after an
 * overflow `stdout` is exactly the first `limit` bytes. An overflow counts as a timeout on purpose,
 * so that two runs that both print without end never match (see DIFF_STDOUT_LIMIT).
 */
export const runDiffCommand = async (
  invocation: DiffInvocation,
): Promise<DiffRun> => {
  const [program, ...fixed] = invocation.argv;
  const input = invocation.stdin ? await readFile(invocation.file) : undefined;
  const args = invocation.stdin ? fixed : [...fixed, invocation.file];
  return new Promise((resolve, reject) => {
    const child = spawn(program as string, args, {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    // A limit below 0 counts as 0: as the end of subarray it would keep all but the last byte.
    let room = Math.max(0, invocation.maxStdoutBytes ?? DIFF_STDOUT_LIMIT);
    let overflowed = false;
    let timedOut = false;
    const stop = (): void => {
      timedOut = true;
      child.kill("SIGKILL");
    };
    // The time limit starts once the child runs, so a program that cannot start leaves no timer.
    let timer: NodeJS.Timeout | undefined;
    child.once("spawn", () => {
      timer = setTimeout(stop, invocation.timeoutMs);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (overflowed) return;
      if (chunk.length <= room) {
        out.push(chunk);
        room -= chunk.length;
        return;
      }
      // One byte too many: keep what still fits and stop the child. Closing our end of the pipe
      // drops what is still on its way and breaks the next write of a program the child left behind.
      overflowed = true;
      out.push(chunk.subarray(0, room));
      stop();
      child.stdout.destroy();
    });
    child.stderr.on("data", () => undefined);
    // A child that exits without reading its stdin closes the pipe; that is not an error here.
    child.stdin.on("error", () => undefined);
    child.once("error", (error) => {
      reject(
        new DiffSpawnError(
          `cannot spawn the ${invocation.role} ${program}: ${error.message}`,
        ),
      );
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({
        // A child may exit by itself just before the kill lands; a stopped run has no exit code.
        code: timedOut ? null : code,
        stdout: Buffer.concat(out).toString("utf8"),
        timedOut,
      });
    });
    child.stdin.end(input);
  });
};
