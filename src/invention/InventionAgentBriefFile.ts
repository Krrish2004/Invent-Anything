import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionSpendSchema,
  type InventionSpend,
} from "../domain/invention/inventionSpend.js";
import { err, ok, type Result } from "../domain/result.js";

/**
 * An agent brief name: a role, then at most two parts of letters, digits and dots, such as
 * `review-1.2-contract`, `panel-1-3`, `judge-1.1` or `critic`. A node id (`1.2`) and a planning
 * brief (`plan-1`) never match, so these functions cannot touch a builder or planner brief.
 */
const AGENT_BRIEF_NAME =
  /^(?:review|refute|panel|judge|critic)(?:-[A-Za-z0-9.]{1,64}){0,2}$/u;
const NAME_LIMIT = 120;

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

/** The file of an agent brief name with the given ending; a name that is none is refused. */
const fileOf = (
  workspace: string,
  name: string,
  ending: string,
  operation: string,
): Result<string, AnalysisError> =>
  name.length <= NAME_LIMIT && AGENT_BRIEF_NAME.test(name)
    ? ok(join(workspace, ".ia", "briefs", `${name}${ending}`))
    : refuse(operation, `"${name}" is not an agent brief name.`);

/** Reads and removes the file; null when it is absent. */
const takeFile = async (
  path: string,
  operation: string,
): Promise<Result<string | null, AnalysisError>> => {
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

/** The spend a cost file records, or null when its text is not a spend record. */
const spendOf = (text: string): InventionSpend | null => {
  try {
    const parsed = inventionSpendSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/** Atomically writes `<workspace>/.ia/briefs/<name>.md`, the brief of a read-only agent, and returns its absolute path. */
export const writeInventionAgentBrief = async (
  workspace: string,
  name: string,
  text: string,
  operation: string,
): Promise<Result<string, AnalysisError>> => {
  const file = fileOf(workspace, name, ".md", operation);
  if (!file.ok) return file;
  const path = file.value;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFileAtomic(path, text, { encoding: "utf8" });
    return ok(path);
  } catch (cause: unknown) {
    return refuse(operation, `Cannot write brief ${path}: ${errorCode(cause)}`);
  }
};

/** Reads and removes `<workspace>/.ia/briefs/<name>.answer.json`; null when the agent wrote none. */
export const takeInventionAgentAnswer = async (
  workspace: string,
  name: string,
  operation: string,
): Promise<Result<string | null, AnalysisError>> => {
  const file = fileOf(workspace, name, ".answer.json", operation);
  return file.ok ? takeFile(file.value, operation) : file;
};

/** Reads and removes `<workspace>/.ia/briefs/<name>.cost.json`, the spend of the run on that brief; null when absent. */
export const takeInventionAgentCost = async (
  workspace: string,
  name: string,
  operation: string,
): Promise<Result<InventionSpend | null, AnalysisError>> => {
  const file = fileOf(workspace, name, ".cost.json", operation);
  if (!file.ok) return file;
  const taken = await takeFile(file.value, operation);
  if (!taken.ok) return taken;
  if (taken.value === null) return ok(null);
  const spend = spendOf(taken.value);
  return spend === null
    ? refuse(operation, `${file.value} is not a valid spend record.`)
    : ok(spend);
};
