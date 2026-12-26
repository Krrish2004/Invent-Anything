import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BUILD_STAMP_FILES,
  type BuildStamp,
  type BuildStampFile,
} from "../domain/invention/inventionBuildStamp.js";

/**
 * The stamp of the compiled files under `root`: one entry per `BUILD_STAMP_FILES`, in that
 * order, with the size in bytes and `Math.floor` of the last write in milliseconds. Null when
 * one file is missing, is no regular file, or cannot be read; it never throws, so a caller
 * can probe before paid work.
 */
export const readBuildStampAt = (root: string): BuildStamp | null => {
  const files: BuildStampFile[] = [];
  try {
    for (const name of BUILD_STAMP_FILES) {
      const info = statSync(resolve(root, name));
      if (!info.isFile()) return null;
      files.push({ name, size: info.size, mtime_ms: Math.floor(info.mtimeMs) });
    }
  } catch {
    return null;
  }
  return { files };
};

/** The folder above this module: `dist/` in a built run, `src/` in a run from source. */
const MODULE_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The stamp of the build `scripts/ia.mjs` loads: the two entry modules under the folder above this
 * module. Null in a run from source, where those files do not exist. Synchronous on purpose:
 * two stat calls, so that composition can take the stamp at once.
 */
export const readBuildStamp = (): BuildStamp | null =>
  readBuildStampAt(MODULE_FOLDER);
