import { statfs } from "node:fs/promises";

const BYTES_PER_MIB = 1024 * 1024;
/** The free disk space a sandbox copy leaves untouched when the environment names no reserve, in MiB. */
const DEFAULT_RESERVE_MB = 1024;
/** A reserve is a whole number of MiB written with at most nine digits. */
const WHOLE_MB = /^\d{1,9}$/u;

/** The seams of the free-space check: the reader of free disk space and the reserve, in bytes. */
export interface SandboxSpaceOptions {
  /** The free bytes of the filesystem that holds a folder, undefined when unknown (default {@link freeDiskBytes}). */
  readonly freeBytes?: (folder: string) => Promise<number | undefined>;
  /** The bytes that must stay free beside the copy (default {@link sandboxReserveBytes}). */
  readonly reserveBytes?: number;
}

/**
 * The bytes an unprivileged process can still write on the filesystem that holds `folder`, read
 * with statfs; undefined for a filesystem that reports no size at all. It rejects when the
 * folder cannot be read.
 */
export const freeDiskBytes = async (
  folder: string,
): Promise<number | undefined> => {
  const stats = await statfs(folder);
  return stats.blocks > 0 ? stats.bavail * stats.bsize : undefined;
};

/**
 * The disk space a sandbox copy must leave free, in bytes: `REA_IA_SANDBOX_RESERVE_MB` whole MiB
 * (0 keeps no reserve), else 1024 MiB. A bad value falls back to the default.
 */
export const sandboxReserveBytes = (
  env: NodeJS.ProcessEnv = process.env,
): number => {
  const text = env.REA_IA_SANDBOX_RESERVE_MB?.trim() ?? "";
  const megabytes = WHOLE_MB.test(text) ? Number(text) : DEFAULT_RESERVE_MB;
  return megabytes * BYTES_PER_MIB;
};

/** The whole MiB that hold `bytes`. */
const mib = (bytes: number): number => Math.ceil(bytes / BYTES_PER_MIB);

/**
 * The refusal for a sandbox copy of `planBytes` into `folder` when the filesystem that holds the
 * folder has less free space than the copy plus the reserve. Undefined when the copy fits, and
 * when the free space cannot be read: an unknown disk never stops a run.
 */
export const sandboxSpaceRefusal = async (
  folder: string,
  planBytes: number,
  options: SandboxSpaceOptions = {},
): Promise<string | undefined> => {
  let free: number | undefined;
  try {
    free = await (options.freeBytes ?? freeDiskBytes)(folder);
  } catch {
    return undefined;
  }
  if (free === undefined || !Number.isFinite(free)) return undefined;
  const reserve = options.reserveBytes ?? sandboxReserveBytes();
  const needed = planBytes + reserve;
  if (free >= needed) return undefined;
  return `Only ${Math.floor(free / BYTES_PER_MIB)} MiB of disk space is free at ${folder}, but a sandbox copy of ${mib(planBytes)} MiB needs ${mib(needed)} MiB there: the copy plus a reserve of ${mib(reserve)} MiB (REA_IA_SANDBOX_RESERVE_MB); free some disk space, set REA_IA_SANDBOX_DIR to a folder on another disk, or run without isolate (a concurrency above 1 can switch isolate on: use a concurrency of 1).`;
};
