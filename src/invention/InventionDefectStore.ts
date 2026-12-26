import {
  appendFile,
  mkdir,
  open,
  readFile,
  type FileHandle,
} from "node:fs/promises";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  defectRowSchema,
  parseDefectRows,
  type DefectRead,
  type DefectRow,
} from "../domain/invention/inventionDefects.js";
import { err, ok, type Result } from "../domain/result.js";

const LINE_FEED = 0x0a;

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const codeOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : cause instanceof Error
      ? cause.message
      : String(cause);

/** Location of the defect list inside a workspace. */
export const inventionDefectsPath = (workspace: string): string =>
  join(workspace, ".ia", "defects.jsonl");

/**
 * A line break when the list ends in a torn line (a crash in the middle of an append), so the next
 * row starts on a line of its own; nothing for a missing, empty or whole list.
 */
const tornLineBreak = async (path: string): Promise<string> => {
  let handle: FileHandle | undefined;
  try {
    handle = await open(path, "r");
    const { size } = await handle.stat();
    if (size === 0) return "";
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] === LINE_FEED ? "" : "\n";
  } catch {
    // A list that cannot be inspected gets no break; the append that follows reports the cause.
    return "";
  } finally {
    await handle?.close();
  }
};

/**
 * Appends validated rows as JSON lines, creating `.ia/` when missing. An invalid row refuses the
 * whole call, and no rows write nothing. One `appendFile` call writes every line, so concurrent
 * writers do not interleave. Nothing is ever rewritten: the list only grows.
 */
export const appendDefectRows = async (
  workspace: string,
  rows: readonly DefectRow[],
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const lines: string[] = [];
  for (const [index, row] of rows.entries()) {
    const checked = defectRowSchema.safeParse(row);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      return refuse(
        operation,
        `Defect row ${index + 1} is invalid at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
      );
    }
    lines.push(JSON.stringify(checked.data));
  }
  if (lines.length === 0) return ok(null);
  const path = inventionDefectsPath(workspace);
  try {
    await mkdir(join(workspace, ".ia"), { recursive: true });
    const lead = await tornLineBreak(path);
    await appendFile(path, `${lead}${lines.join("\n")}\n`, "utf8");
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot append to defect list ${path}: ${codeOf(cause)}`,
    );
  }
};

/** Reads the defect list; a missing file is empty, and an unreadable line is skipped and reported. */
export const readDefectRows = async (
  workspace: string,
  operation: string,
): Promise<Result<DefectRead, AnalysisError>> => {
  const path = inventionDefectsPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return codeOf(cause) === "ENOENT"
      ? ok({ rows: [], skipped: [] })
      : refuse(operation, `Cannot read defect list ${path}: ${codeOf(cause)}`);
  }
  return ok(parseDefectRows(text));
};
