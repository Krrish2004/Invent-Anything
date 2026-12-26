import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  bootTestName,
  isBootTestData,
} from "../domain/invention/inventionBootTestCommand.js";
import type { InventionBuildFile } from "../domain/invention/inventionLedger.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** Counts the lines of the text that hold at least one non-whitespace character. */
export const countNonBlankLines = (text: string): number =>
  text.split(/\r\n|\r|\n/u).filter((line) => line.trim() !== "").length;

const errorCode = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : "UNKNOWN";

/** Measures the named workspace files, refusing anything outside the workspace or not measurable. */
export const measureInventionFiles = async (
  workspace: string,
  paths: readonly string[],
  operation: string,
): Promise<Result<readonly InventionBuildFile[], AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const files: InventionBuildFile[] = [];
  const seen = new Set<string>();
  let current = workspace;
  try {
    const root = await realpath(workspace);
    for (const path of paths) {
      current = path;
      const selected = resolve(root, path);
      let real: string;
      try {
        real = await realpath(selected);
      } catch (cause) {
        if (errorCode(cause) === "ENOENT") {
          return refuse(`File "${path}" does not exist in the workspace.`);
        }
        throw cause;
      }
      if (!isPathWithinRoot(root, real)) {
        return refuse(`File "${path}" resolves outside the workspace.`);
      }
      // The recipe selects boot inputs by their workspace names, including when they are links.
      const name = relative(root, selected).split(sep).join("/");
      const reported =
        isBootTestData(name) || bootTestName(name) !== undefined
          ? name
          : relative(root, real).split(sep).join("/");
      const info = await stat(real);
      if (!info.isFile()) {
        return refuse(`Path "${path}" is not a regular file.`);
      }
      if (info.size > MAX_FILE_BYTES) {
        return refuse(`File "${path}" is larger than 4 MiB.`);
      }
      if (seen.has(reported)) {
        return refuse(`File "${reported}" is listed twice.`);
      }
      seen.add(reported);
      const bytes = await readFile(real);
      files.push({
        path: reported,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        loc: countNonBlankLines(bytes.toString("utf8")),
      });
    }
  } catch (cause) {
    return refuse(
      `Could not measure "${current}" (error ${errorCode(cause)}).`,
    );
  }
  return ok(files);
};
