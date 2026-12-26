import type { FileHandle } from "node:fs/promises";

import { qemuFaultSummary } from "../domain/invention/inventionQemuLog.js";
import { withBootFile } from "./inventionBootFiles.js";

/** The debug log side of `invention-boot`: what QEMU's interrupt log says about a failed run. */

/**
 * Bytes read at each end of QEMU's debug log (1 MiB). QEMU writes a block per interrupt, so a
 * kernel with a running timer fills the start of the log with its ticks, and the faults that ended
 * the run are at the end.
 */
const LOG_END_BYTES = 1024 * 1024;

/** Up to `length` bytes of an open file, from byte `position` on. */
const readAt = async (
  handle: FileHandle,
  position: number,
  length: number,
): Promise<Buffer> => {
  if (length <= 0) return Buffer.alloc(0);
  const bytes = Buffer.alloc(length);
  const { bytesRead } = await handle.read(bytes, 0, length, position);
  return bytes.subarray(0, bytesRead);
};

/** The text without the line that a cut at its end left unfinished. */
const beforeCut = (text: string): string =>
  text.slice(0, text.lastIndexOf("\n") + 1);

/** The text without the line that a cut at its start left without a beginning. */
const afterCut = (text: string): string =>
  text.includes("\n") ? text.slice(text.indexOf("\n") + 1) : "";

/**
 * The text at both ends of a file, read as UTF-8: the whole file when it holds at most twice
 * `bytes` bytes, else its first and its last `bytes` bytes with an empty line where the middle
 * was. The line each of the two cuts runs through is left out, so no line comes back in part.
 * Rejects when the file cannot be read.
 */
export const readEnds = async (path: string, bytes: number): Promise<string> =>
  withBootFile(path, async (handle) => {
    const { size } = await handle.stat();
    const head = await readAt(handle, 0, Math.min(bytes, size));
    const from = Math.max(bytes, size - bytes);
    const tail = await readAt(handle, from, size - from);
    // No middle is left out: decode the two pieces as one, so a character cut between them is whole.
    if (from === bytes) return Buffer.concat([head, tail]).toString("utf8");
    const start = beforeCut(head.toString("utf8"));
    const end = afterCut(tail.toString("utf8"));
    return `${start}\n${end}`;
  });

/**
 * The fault summary of QEMU's debug log (`qemuFaultSummary`), from the first and the last 1 MiB of
 * the file. Empty when there is no log, as when QEMU could not start. Never rejects.
 */
export const debugLogSummary = async (log: string): Promise<string> => {
  try {
    return qemuFaultSummary(await readEnds(log, LOG_END_BYTES));
  } catch {
    // QEMU wrote no log, as when it could not start; its own message says why.
    return "";
  }
};
