import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  guestErrorLines,
  matchingTraceEvents,
  missingTrace,
} from "../domain/invention/inventionQemuGuestLog.js";
import { err, ok, type Result } from "../domain/result.js";
import { readBoundedFileBytes } from "../process/BoundedFileBytes.js";
import { BOOT_LOG_BYTES, withBootFile } from "./inventionBootFiles.js";

const exec = promisify(execFile);

export const listTraceEvents = async (
  qemu: string,
  pattern: string,
  signal?: AbortSignal,
): Promise<Result<string[], string>> => {
  try {
    const { stdout, stderr } = await exec(qemu, ["-trace", "help"], {
      encoding: "utf8",
      timeout: 10_000,
      maxBuffer: 8 * 1024 * 1024,
      killSignal: "SIGKILL",
      ...(signal !== undefined && { signal }),
    });
    return ok(matchingTraceEvents(`${stdout}\n${stderr}`, pattern));
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(`cannot list the trace events of ${qemu}: ${reason}`);
  }
};

interface BootOracles {
  readonly reasons: readonly string[];
  readonly faults: readonly string[];
}

const readLog = async (path: string): Promise<Result<string, string>> => {
  try {
    const bytes = await withBootFile(path, (handle) =>
      readBoundedFileBytes(handle, BOOT_LOG_BYTES),
    );
    return bytes === undefined
      ? err("QEMU's log passed its size limit")
      : ok(bytes.toString("utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return ok("");
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(`cannot read QEMU's log ${path}: ${reason}`);
  }
};

export const bootOracles = async (
  path: string,
  traces: readonly string[],
  traceFile: string | undefined,
): Promise<BootOracles> => {
  const log = await readLog(path);
  if (!log.ok) return { reasons: [log.error], faults: [] };
  const guest = guestErrorLines(log.value);
  const [first] = guest;
  const missing = missingTrace(log.value, traces);
  const after = missing?.after == null ? "" : ` after ${missing.after}`;
  return {
    reasons: [
      ...(first === undefined ? [] : [`QEMU reported a guest error: ${first}`]),
      ...(missing === undefined
        ? []
        : [
            `trace event ${missing.event} (number ${missing.position} in ${traceFile}) did not occur${after}`,
          ]),
    ],
    faults: guest.map((line) => `guest error: ${line}`),
  };
};
