import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionBudgetSchema,
  type InventionBudget,
} from "../domain/invention/inventionBudget.js";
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

/** Location of the project budget file inside a workspace. */
export const inventionBudgetPath = (workspace: string): string =>
  join(workspace, ".ia", "budget.json");

/**
 * Reads `.ia/budget.json`; a missing file is null. A file that cannot be read, is not JSON or does
 * not match the schema is a refusal that names the path and the first issue. IA never writes this
 * file: the user writes the budget, and a budget that is spelt wrong must stop paid work, not pass.
 */
export const readInventionBudget = async (
  workspace: string,
  operation: string,
): Promise<Result<InventionBudget | null, AnalysisError>> => {
  const path = inventionBudgetPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok(null)
      : refuse(operation, `Cannot read budget ${path}: ${errorCode(cause)}`);
  }
  const parsed = safeParseJson(text);
  if (!parsed.ok) {
    return refuse(
      operation,
      `Budget ${path} is not valid JSON: ${parsed.error}`,
    );
  }
  const checked = inventionBudgetSchema.safeParse(parsed.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return refuse(
    operation,
    `Budget ${path} does not match the budget schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};
