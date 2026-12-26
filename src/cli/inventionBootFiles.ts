import { constants } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";

import { checkMultibootImage } from "../domain/invention/inventionMultibootCheck.js";
import { err, ok, type Result } from "../domain/result.js";
import { readBoundedFileBytes } from "../process/BoundedFileBytes.js";

export const BOOT_INPUT_BYTES = 1024 * 1024;
export const BOOT_LOG_BYTES = 16 * 1024 * 1024;
const KERNEL_HEAD_BYTES = 8192;
const LOG_POLL_MS = 250;
const LOG_OVERFLOW =
  "QEMU's log passed its size limit, so QEMU was stopped: the kernel takes interrupts or faults, or the device reports guest errors, without end";

export const withBootFile = async <T>(
  path: string,
  read: (handle: FileHandle) => Promise<T>,
): Promise<T> => {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NONBLOCK ?? 0),
  );
  try {
    if (!(await handle.stat()).isFile())
      throw new Error("expected a regular file");
    return await read(handle);
  } finally {
    await handle.close();
  }
};

export const readBootText = async (
  what: string,
  path: string,
): Promise<Result<string, string>> => {
  try {
    const bytes = await withBootFile(path, (handle) =>
      readBoundedFileBytes(handle, BOOT_INPUT_BYTES),
    );
    if (bytes === undefined)
      return err(`${what} ${path} exceeds ${BOOT_INPUT_BYTES} bytes`);
    return ok(bytes.toString("utf8"));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(`cannot read ${what} ${path}: ${reason}`);
  }
};

/** What the multiboot check finds wrong with the kernel image, or null on success. */
export const bootKernelProblem = async (
  kernel: string,
): Promise<string | null> => {
  try {
    const image = await withBootFile(kernel, async (handle) => {
      const head = Buffer.alloc(KERNEL_HEAD_BYTES);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      return head.subarray(0, bytesRead);
    });
    const header = checkMultibootImage(image);
    return header.ok ? null : `${kernel}: ${header.error}`;
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return `cannot read the kernel image ${kernel}: ${reason}`;
  }
};

/** Report when QEMU's debug log passes its limit. The run owns the timer. */
export const watchBootLog = (
  log: {
    readonly debugLog: string | null;
    readonly maxLogBytes?: number | undefined;
  },
  overflow: (reason: string) => void,
): NodeJS.Timeout | undefined => {
  const { debugLog } = log;
  if (debugLog === null) return undefined;
  const limit = log.maxLogBytes ?? BOOT_LOG_BYTES;
  return setInterval(() => {
    void stat(debugLog).then(
      (found) => {
        if (found.size > limit) overflow(LOG_OVERFLOW);
      },
      () => undefined,
    );
  }, LOG_POLL_MS);
};
