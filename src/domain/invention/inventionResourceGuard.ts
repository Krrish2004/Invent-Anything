/** `/proc/meminfo` counts in "kB" of 1024 bytes; the guard works in MiB. */
const KIB_PER_MIB = 1024;
/** The floor, the reserve and the size of one worker when the environment names none. */
const DEFAULT_MIN_FREE_MB = 1536;
const DEFAULT_RESERVE_MB = 2048;
const DEFAULT_WORKER_MB = 1024;

/** The `/proc/meminfo` lines the guard reads: a name, then a whole number of kB. */
const MEMINFO_LINE =
  /^(MemTotal|MemAvailable|SwapFree):[ \t]+(\d{1,15})[ \t]+kB[ \t]*$/gmu;
/** A setting is a whole number of MiB written with at most nine digits. */
const WHOLE_MB = /^\d{1,9}$/u;

/** What the machine reports about its memory, in MiB; a field it does not report stays undefined. */
export interface MemoryFacts {
  readonly totalMb?: number | undefined;
  readonly availableMb?: number | undefined;
  readonly swapFreeMb?: number | undefined;
}

/** The guard's settings in MiB: `minFreeMb` 0 switches the guard off, `workerMb` is at least 1. */
export interface ResourceGuardSettings {
  readonly minFreeMb: number;
  readonly reserveMb: number;
  readonly workerMb: number;
}

/** The concurrency memory allows, with a one-sentence reason when it is under the request. */
export interface AllowedConcurrency {
  readonly concurrency: number;
  readonly reason?: string;
}

/** The environment the settings come from, such as `process.env`. */
type GuardEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * The memory facts in the text of `/proc/meminfo`. A line counts when it reads
 * `Name: <digits> kB`; the first line of a name wins and every other line is skipped.
 * Sizes are rounded down to whole MiB.
 */
export const parseMemInfo = (text: string): MemoryFacts => {
  const mib = new Map<string, number>();
  for (const [, name, kib] of text.matchAll(MEMINFO_LINE)) {
    if (name === undefined || kib === undefined || mib.has(name)) continue;
    mib.set(name, Math.floor(Number(kib) / KIB_PER_MIB));
  }
  return {
    totalMb: mib.get("MemTotal"),
    availableMb: mib.get("MemAvailable"),
    swapFreeMb: mib.get("SwapFree"),
  };
};

/** A whole number of MiB from an environment value; anything else, or a value under `least`, gives `fallback`. */
const megabytes = (
  raw: string | undefined,
  fallback: number,
  least = 0,
): number => {
  const text = raw?.trim() ?? "";
  if (!WHOLE_MB.test(text)) return fallback;
  const value = Number(text);
  return value < least ? fallback : value;
};

/**
 * The guard's settings from the environment: `REA_IA_MIN_FREE_MB` (the floor under which IA
 * refuses to start work, default 1536; 0 switches the whole guard off), `REA_IA_RESERVE_MB`
 * (memory left for the rest of the machine, default 2048) and `REA_IA_WORKER_MB` (the estimate
 * for one concurrent worker, default 1024, at least 1). A bad value falls back to its default.
 */
export const resourceGuardSettings = (
  env: GuardEnvironment,
): ResourceGuardSettings => ({
  minFreeMb: megabytes(env.REA_IA_MIN_FREE_MB, DEFAULT_MIN_FREE_MB),
  reserveMb: megabytes(env.REA_IA_RESERVE_MB, DEFAULT_RESERVE_MB),
  workerMb: megabytes(env.REA_IA_WORKER_MB, DEFAULT_WORKER_MB, 1),
});

/** The available memory the guard acts on; undefined when the guard is off or the machine did not report it. */
const availableOf = (
  facts: MemoryFacts | undefined,
  settings: ResourceGuardSettings,
): number | undefined => {
  if (settings.minFreeMb <= 0) return undefined;
  const available = facts?.availableMb;
  return Number.isFinite(available) ? available : undefined;
};

/**
 * The concurrency the available memory allows for a request: one worker for each `workerMb`
 * above `reserveMb`, at least 1 and at most `requested`. When not even one worker fits above
 * the reserve the result is still 1, and the reason says that no worker fits. The request
 * stands when the guard is off or the available memory is unknown.
 */
export const allowedConcurrency = (
  requested: number,
  facts: MemoryFacts | undefined,
  settings: ResourceGuardSettings,
): AllowedConcurrency => {
  const available = availableOf(facts, settings);
  if (available === undefined) return { concurrency: requested };
  const room = Math.floor((available - settings.reserveMb) / settings.workerMb);
  const concurrency = Math.max(1, Math.min(requested, room));
  if (concurrency >= requested) return { concurrency };
  const verdict =
    room >= 1
      ? `Memory allows a concurrency of ${concurrency}`
      : "No worker fits above the reserve, so the concurrency is the minimum of 1";
  return {
    concurrency,
    reason: `${verdict}, not the requested ${requested}: ${available} MiB is available, ${settings.reserveMb} MiB is kept in reserve (REA_IA_RESERVE_MB) and each worker is counted as ${settings.workerMb} MiB (REA_IA_WORKER_MB).`,
  };
};

/**
 * The refusal to start work when the available memory is under the `minFreeMb` floor; undefined
 * when there is enough memory, the guard is off, or the available memory is unknown (as on
 * systems that are not Linux).
 */
export const memoryRefusal = (
  facts: MemoryFacts | undefined,
  settings: ResourceGuardSettings,
): string | undefined => {
  const available = availableOf(facts, settings);
  if (available === undefined || available >= settings.minFreeMb)
    return undefined;
  const total = facts?.totalMb;
  const swap = facts?.swapFreeMb;
  const share = total === undefined ? "" : ` of the machine's ${total} MiB`;
  const swapNote = swap === undefined ? "" : ` (${swap} MiB of swap is free)`;
  return `Only ${available} MiB${share} of memory is available${swapNote}, under the ${settings.minFreeMb} MiB floor IA needs to start work; close other programs, or set REA_IA_MIN_FREE_MB=0 to switch the guard off.`;
};
