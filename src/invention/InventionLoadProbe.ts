import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";

import { parseLoadAverage } from "../domain/invention/inventionTimeLimits.js";

/** Where Linux reports the load average. */
const LOADAVG_PATH = "/proc/loadavg";

/**
 * The machine's load average of the last minute, read from the loadavg file at `path`, and the
 * number of CPUs this process may use. The load is undefined when the file cannot be read or does
 * not start with a number, as on systems that are not Linux. It never throws, so a caller can
 * probe before each run.
 */
export const probeLoad = async (
  path: string = LOADAVG_PATH,
): Promise<{ readonly load: number | undefined; readonly cpus: number }> => {
  const cpus = availableParallelism();
  try {
    return { load: parseLoadAverage(await readFile(path, "utf8")), cpus };
  } catch {
    return { load: undefined, cpus };
  }
};
