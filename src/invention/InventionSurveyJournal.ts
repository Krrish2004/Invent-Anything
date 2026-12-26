import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionSurveyRowSchema,
  type InventionSurveyRow,
} from "../domain/invention/inventionSurveyJournal.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";

/** Rows read from the journal, and the 1-based numbers of the lines that could not be read. */
export interface InventionSurveyRead {
  readonly rows: readonly InventionSurveyRow[];
  readonly skipped: readonly {
    readonly line: number;
    readonly reason: string;
  }[];
}

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const codeOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : cause instanceof Error
      ? cause.message
      : String(cause);

/** Location of the survey journal inside a workspace. */
export const inventionSurveyJournalPath = (workspace: string): string =>
  join(workspace, ".ia", "survey.jsonl");

/**
 * Appends one validated row as a single JSON line, creating `.ia/` when missing.
 * One `appendFile` call writes the whole line, so concurrent workers do not interleave.
 */
export const appendSurveyRow = async (
  workspace: string,
  row: InventionSurveyRow,
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const checked = inventionSurveyRowSchema.safeParse(row);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return refuse(
      operation,
      `Survey row is invalid at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
    );
  }
  const path = inventionSurveyJournalPath(workspace);
  try {
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await appendFile(path, `${JSON.stringify(checked.data)}\n`, "utf8");
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot append to survey journal ${path}: ${codeOf(cause)}`,
    );
  }
};

const parseLine = (text: string): Result<InventionSurveyRow, string> => {
  const json = safeParseJson(text);
  if (!json.ok) return err(`not valid JSON: ${json.error}`);
  const checked = inventionSurveyRowSchema.safeParse(json.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return err(
    `does not match the row schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads the journal; a missing file is empty, and an unreadable line is skipped and reported. */
export const readSurveyRows = async (
  workspace: string,
  operation: string,
): Promise<Result<InventionSurveyRead, AnalysisError>> => {
  const path = inventionSurveyJournalPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return codeOf(cause) === "ENOENT"
      ? ok({ rows: [], skipped: [] })
      : refuse(
          operation,
          `Cannot read survey journal ${path}: ${codeOf(cause)}`,
        );
  }
  const rows: InventionSurveyRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    const parsed = parseLine(line);
    if (parsed.ok) rows.push(parsed.value);
    else skipped.push({ line: index + 1, reason: parsed.error });
  }
  return ok({ rows, skipped });
};
