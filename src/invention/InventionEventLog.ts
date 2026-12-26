import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionEventSchema,
  type InventionEvent,
} from "../domain/invention/inventionEvents.js";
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

/** Location of the invention event log inside a workspace. */
export const inventionEventLogPath = (workspace: string): string =>
  join(workspace, ".ia", "events.jsonl");

/** Appends one accepted command as a JSON line, creating `.ia/` when missing. */
export const appendInventionEvent = async (
  workspace: string,
  event: InventionEvent,
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const path = inventionEventLogPath(workspace);
  try {
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await appendFile(path, `${JSON.stringify(event)}\n`, "utf8");
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot append to event log ${path}: ${errorCode(cause)}`,
    );
  }
};

const parseLine = (
  text: string,
  index: number,
  path: string,
): Result<InventionEvent, string> => {
  const where = `Event log ${path} line ${index + 1}`;
  const json = safeParseJson(text);
  if (!json.ok) return err(`${where} is not valid JSON: ${json.error}`);
  const checked = inventionEventSchema.safeParse(json.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return err(
    `${where} does not match the event schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads the event log in order; a missing file is `[]` and a bad line is refused by number. */
export const readInventionEvents = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly InventionEvent[], AnalysisError>> => {
  const path = inventionEventLogPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok([])
      : refuse(operation, `Cannot read event log ${path}: ${errorCode(cause)}`);
  }
  const events: InventionEvent[] = [];
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line === "" && index === lines.length - 1) break;
    const parsed = parseLine(line, index, path);
    if (!parsed.ok) return refuse(operation, parsed.error);
    events.push(parsed.value);
  }
  return ok(events);
};
