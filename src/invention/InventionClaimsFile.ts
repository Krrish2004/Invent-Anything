import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionClaimsSchema,
  type InventionClaim,
} from "../domain/invention/inventionClaims.js";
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

/** Location of the claims file inside a workspace. */
export const inventionClaimsPath = (workspace: string): string =>
  join(workspace, ".ia", "claims.json");

const checkClaims = (
  value: unknown,
  path: string,
  operation: string,
): Result<readonly InventionClaim[], AnalysisError> => {
  const checked = inventionClaimsSchema.safeParse(value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return refuse(
    operation,
    `Claims ${path} do not match the claims schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads `.ia/claims.json`; a missing file is `[]`. */
export const readInventionClaims = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly InventionClaim[], AnalysisError>> => {
  const path = inventionClaimsPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok([])
      : refuse(operation, `Cannot read claims ${path}: ${errorCode(cause)}`);
  }
  const parsed = safeParseJson(text);
  if (!parsed.ok) {
    return refuse(
      operation,
      `Claims ${path} are not valid JSON: ${parsed.error}`,
    );
  }
  return checkClaims(parsed.value, path, operation);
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

/** Atomically replaces `.ia/claims.json`; the workspace directory must already exist. */
export const writeInventionClaims = async (
  workspace: string,
  claims: readonly InventionClaim[],
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const path = inventionClaimsPath(workspace);
  const checked = checkClaims(claims, path, operation);
  if (!checked.ok) return checked;
  const problem = await workspaceProblem(workspace);
  if (problem !== null) return refuse(operation, problem);
  try {
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFileAtomic(path, `${JSON.stringify(checked.value, null, 2)}\n`, {
      encoding: "utf8",
    });
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot write claims ${path}: ${errorCode(cause)}`,
    );
  }
};
