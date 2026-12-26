import { readFile } from "node:fs/promises";

import {
  parseMemInfo,
  type MemoryFacts,
} from "../domain/invention/inventionResourceGuard.js";

/** Where Linux reports the machine's memory. */
const MEMINFO_PATH = "/proc/meminfo";

/**
 * The machine's memory facts, read from the meminfo file at `path`; undefined when the file
 * cannot be read, as on systems that are not Linux. It never throws, so a caller can probe
 * before each piece of work.
 */
export const probeMemory = async (
  path: string = MEMINFO_PATH,
): Promise<MemoryFacts | undefined> => {
  try {
    return parseMemInfo(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
};
