import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";
import { z } from "zod";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { inventionNodeIdSchema } from "../domain/invention/inventionLedger.js";
import {
  inventionSpendSchema,
  type InventionSpend,
} from "../domain/invention/inventionSpend.js";
import { err, ok, type Result } from "../domain/result.js";

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

/** A node id, or `plan-` and a node id for a planning brief. */
const briefNameSchema = z.union([
  inventionNodeIdSchema,
  z.templateLiteral(["plan-", inventionNodeIdSchema]),
]);

/** Atomically writes `<workspace>/.ia/briefs/<nodeId>.md` and returns its absolute path. */
export const writeInventionBrief = async (
  workspace: string,
  nodeId: string,
  text: string,
  operation: string,
): Promise<Result<string, AnalysisError>> => {
  if (!briefNameSchema.safeParse(nodeId).success)
    return refuse(operation, `"${nodeId}" is not an invention node id.`);
  const directory = join(workspace, ".ia", "briefs");
  const path = join(directory, `${nodeId}.md`);
  try {
    await mkdir(directory, { recursive: true });
    await writeFileAtomic(path, text, { encoding: "utf8" });
    return ok(path);
  } catch (cause: unknown) {
    return refuse(operation, `Cannot write brief ${path}: ${errorCode(cause)}`);
  }
};

/** Reads and removes `<workspace>/.ia/briefs/plan-<nodeId>.answer.json`; null when the planner wrote none. */
export const takeInventionPlanAnswer = async (
  workspace: string,
  nodeId: string,
  operation: string,
): Promise<Result<string | null, AnalysisError>> => {
  if (!inventionNodeIdSchema.safeParse(nodeId).success)
    return refuse(operation, `"${nodeId}" is not an invention node id.`);
  const path = join(workspace, ".ia", "briefs", `plan-${nodeId}.answer.json`);
  try {
    const text = await readFile(path, "utf8");
    await rm(path, { force: true });
    return ok(text);
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok(null)
      : refuse(operation, `Cannot read ${path}: ${errorCode(cause)}`);
  }
};

/** Reads and removes `<workspace>/.ia/briefs/<briefId>.cost.json`, the spend of the claude run on that brief; null when absent. */
export const takeInventionRunCost = async (
  workspace: string,
  briefId: string,
  operation: string,
): Promise<Result<InventionSpend | null, AnalysisError>> => {
  if (!briefNameSchema.safeParse(briefId).success)
    return refuse(operation, `"${briefId}" is not an invention node id.`);
  const path = join(workspace, ".ia", "briefs", `${briefId}.cost.json`);
  try {
    const text = await readFile(path, "utf8");
    await rm(path, { force: true });
    const parsed = inventionSpendSchema.safeParse(JSON.parse(text));
    return parsed.success
      ? ok(parsed.data)
      : refuse(operation, `${path} is not a valid spend record.`);
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok(null)
      : refuse(operation, `Cannot read ${path}: ${errorCode(cause)}`);
  }
};
