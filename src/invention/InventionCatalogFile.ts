import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionCatalogEntrySchema,
  type InventionCatalogEntry,
} from "../domain/invention/inventionCatalog.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";

const MIB = 1024 * 1024;
/** The largest catalog a read accepts, so the largest an append may leave. */
const maxCatalogBytes = 16 * MIB;

const limitText = (bytes: number): string =>
  bytes >= MIB && bytes % MIB === 0 ? `${bytes / MIB} MiB` : `${bytes} bytes`;

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

/** A refusal of a request that fits the input contract: the catalog's size is the obstacle. */
const refuseSize = (operation: string, userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(operation, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    return String(cause.code);
  }
  return cause instanceof Error ? cause.message : String(cause);
};

/** Null when the path is absolute and is not a directory; else the reason. */
const pathProblem = async (catalog: string): Promise<string | null> => {
  if (!isAbsolute(catalog)) {
    return `Catalog path ${catalog} must be absolute`;
  }
  try {
    return (await stat(catalog)).isDirectory()
      ? `Catalog path ${catalog} is a directory`
      : null;
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? null
      : `Cannot inspect catalog ${catalog}: ${errorCode(cause)}`;
  }
};

/** The catalog's size in bytes; 0 when the file does not exist yet. */
const sizeOf = async (catalog: string): Promise<number> => {
  try {
    return (await stat(catalog)).size;
  } catch (cause: unknown) {
    if (errorCode(cause) === "ENOENT") return 0;
    throw cause;
  }
};

/** Null when the catalog still fits `maxBytes` with `text` appended; else the reason. */
const sizeProblem = async (
  catalog: string,
  text: string,
  maxBytes: number,
): Promise<string | null> => {
  const size = await sizeOf(catalog);
  const added = Buffer.byteLength(text, "utf8");
  if (size + added <= maxBytes) return null;
  const limit = limitText(maxBytes);
  return size === 0
    ? `These entries take ${added} bytes, more than the ${limit} a catalog may hold and still be read, so no catalog file can take them in one publish. Nothing was written to ${catalog}.`
    : `Catalog ${catalog} holds ${size} bytes and this append adds ${added}: it would pass the limit of ${limit} and could then not be read. Nothing was written. Publish to a new catalog file.`;
};

/**
 * Appends one JSON line per entry, creating the parent directory when missing.
 * Refuses, writing nothing, an append that would take the file past `maxBytes`,
 * the most a read accepts.
 */
export const appendInventionCatalog = async (
  catalog: string,
  entries: readonly InventionCatalogEntry[],
  operation: string,
  maxBytes = maxCatalogBytes,
): Promise<Result<null, AnalysisError>> => {
  const problem = await pathProblem(catalog);
  if (problem !== null) return refuse(operation, problem);
  const lines: string[] = [];
  for (const [index, entry] of entries.entries()) {
    const checked = inventionCatalogEntrySchema.safeParse(entry);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      return refuse(
        operation,
        `Catalog entry ${index + 1} does not match the catalog schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
      );
    }
    lines.push(JSON.stringify(checked.data));
  }
  if (lines.length === 0) return ok(null);
  const text = `${lines.join("\n")}\n`;
  try {
    const full = await sizeProblem(catalog, text, maxBytes);
    if (full !== null) return refuseSize(operation, full);
    await mkdir(dirname(catalog), { recursive: true });
    await appendFile(catalog, text, "utf8");
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot append to catalog ${catalog}: ${errorCode(cause)}`,
    );
  }
};

const parseLine = (
  text: string,
  index: number,
  catalog: string,
): Result<InventionCatalogEntry, string> => {
  const where = `Catalog ${catalog} line ${index + 1}`;
  const json = safeParseJson(text);
  if (!json.ok) return err(`${where} is not valid JSON: ${json.error}`);
  const checked = inventionCatalogEntrySchema.safeParse(json.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return err(
    `${where} does not match the catalog schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads the catalog in order; a missing file is `[]`, a bad line is refused by number, and so is a file over `maxBytes`. */
export const readInventionCatalog = async (
  catalog: string,
  operation: string,
  maxBytes = maxCatalogBytes,
): Promise<Result<readonly InventionCatalogEntry[], AnalysisError>> => {
  const problem = await pathProblem(catalog);
  if (problem !== null) return refuse(operation, problem);
  let text: string;
  try {
    if ((await stat(catalog)).size > maxBytes) {
      return refuseSize(
        operation,
        `Catalog ${catalog} exceeds ${limitText(maxBytes)}`,
      );
    }
    text = await readFile(catalog, "utf8");
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok([])
      : refuse(
          operation,
          `Cannot read catalog ${catalog}: ${errorCode(cause)}`,
        );
  }
  const entries: InventionCatalogEntry[] = [];
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line === "" && index === lines.length - 1) break;
    const parsed = parseLine(line, index, catalog);
    if (!parsed.ok) return refuse(operation, parsed.error);
    entries.push(parsed.value);
  }
  return ok(entries);
};
