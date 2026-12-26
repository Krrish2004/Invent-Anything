import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { inventionNodeIdSchema } from "../domain/invention/inventionLedger.js";
import { err, ok, type Result } from "../domain/result.js";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

/** Atomically writes `<workspace>/.ia/builds/<nodeId>/attempt-<n>.log` and returns its absolute path. */
export const writeInventionBuildLog = async (
  workspace: string,
  log: {
    readonly nodeId: string;
    readonly attempt: number;
    readonly text: string;
  },
  operation: string,
): Promise<Result<string, AnalysisError>> => {
  if (!inventionNodeIdSchema.safeParse(log.nodeId).success)
    return refuse(operation, `"${log.nodeId}" is not an invention node id.`);
  if (!Number.isInteger(log.attempt) || log.attempt < 1)
    return refuse(operation, `"${log.attempt}" is not an attempt number.`);
  const directory = join(workspace, ".ia", "builds", log.nodeId);
  const path = join(directory, `attempt-${log.attempt}.log`);
  try {
    await mkdir(directory, { recursive: true });
    await writeFileAtomic(path, log.text, { encoding: "utf8" });
    return ok(path);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot write build log ${path}: ${errorCode(cause)}`,
    );
  }
};
