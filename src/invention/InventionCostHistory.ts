import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  EMPTY_COST_HISTORY,
  inventionCostHistorySchema,
  type InventionCostHistory,
  type InventionCostHistoryRead,
} from "../domain/invention/inventionCostHistory.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    return String(cause.code);
  }
  return cause instanceof Error ? cause.message : String(cause);
};

/** Location of the cost history inside a workspace. */
export const inventionCostHistoryPath = (workspace: string): string =>
  join(workspace, ".ia", "costs.json");

const unusable = (path: string, why: string): InventionCostHistoryRead => ({
  history: EMPTY_COST_HISTORY,
  problem: `The cost history ${path} is unusable (${why}), so IA estimates without it and will rewrite it.`,
});

/** Reads `.ia/costs.json`; a missing file is no history, a corrupt one is no history plus a problem. Never fails. */
export const readInventionCostHistory = async (
  workspace: string,
  _operation: string,
): Promise<Result<InventionCostHistoryRead, AnalysisError>> => {
  const path = inventionCostHistoryPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return ok(
      errorCode(cause) === "ENOENT"
        ? { history: EMPTY_COST_HISTORY }
        : unusable(path, `cannot read: ${errorCode(cause)}`),
    );
  }
  const parsed = safeParseJson(text);
  if (!parsed.ok) return ok(unusable(path, `not valid JSON: ${parsed.error}`));
  const checked = inventionCostHistorySchema.safeParse(parsed.value);
  if (checked.success) return ok({ history: checked.data });
  const issue = checked.error.issues[0];
  return ok(
    unusable(
      path,
      `schema violation at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
    ),
  );
};

const workspaceProblem = async (workspace: string): Promise<string | null> => {
  try {
    return (await stat(workspace)).isDirectory()
      ? null
      : `Workspace ${workspace} is not a directory`;
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? `Workspace ${workspace} does not exist`
      : `Cannot inspect workspace ${workspace}: ${errorCode(cause)}`;
  }
};

/** Atomically replaces `.ia/costs.json`; the workspace directory must already exist. */
export const writeInventionCostHistory = async (
  workspace: string,
  history: InventionCostHistory,
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const path = inventionCostHistoryPath(workspace);
  const checked = inventionCostHistorySchema.safeParse(history);
  if (!checked.success)
    return refuse(operation, `Cost history ${path} is invalid`);
  const problem = await workspaceProblem(workspace);
  if (problem !== null) return refuse(operation, problem);
  try {
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFileAtomic(path, `${JSON.stringify(checked.data, null, 2)}\n`, {
      encoding: "utf8",
    });
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot write cost history ${path}: ${errorCode(cause)}`,
    );
  }
};
