import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { isBootSideFile } from "../domain/invention/inventionBootTestCommand.js";
import { err, ok, type Result } from "../domain/result.js";

/** The boot recipe sees live directory entries, including Git-ignored inputs. */
export const listInventionBootInputs = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  const directory = join(workspace, "tests");
  try {
    const entries = await readdir(directory);
    return ok(
      entries
        .map((name) => `tests/${name}`)
        .filter(isBootSideFile)
        .sort(),
    );
  } catch (cause) {
    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "ENOENT"
    )
      return ok([]);
    return err(
      new AnalysisInputError(operation, {
        userMessage: `Cannot list boot inputs in ${directory}.`,
        cause,
      }),
    );
  }
};
