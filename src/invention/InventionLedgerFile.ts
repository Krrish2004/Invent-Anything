import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import {
  inventionLedgerSchema,
  type InventionLedger,
} from "../domain/invention/inventionLedger.js";
import { inventionLedgerProblems } from "../domain/invention/inventionModel.js";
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

const isMissing = (cause: unknown): boolean => errorCode(cause) === "ENOENT";

/** Location of the invention ledger inside a workspace. */
export const inventionLedgerPath = (workspace: string): string =>
  join(workspace, ".ia", "invention.json");

const parseLedger = (
  text: string,
  path: string,
  operation: string,
): Result<InventionLedger, AnalysisError> => {
  const parsed = safeParseJson(text);
  if (!parsed.ok) {
    return refuse(
      operation,
      `Ledger ${path} is not valid JSON: ${parsed.error}`,
    );
  }
  const checked = inventionLedgerSchema.safeParse(parsed.value);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    const where = issue?.path.join(".") ?? "";
    return refuse(
      operation,
      `Ledger ${path} does not match the ledger schema at "${where}": ${issue?.message ?? "invalid"}`,
    );
  }
  const [problem] = inventionLedgerProblems(checked.data);
  return problem === undefined
    ? ok(checked.data)
    : refuse(operation, `Ledger ${path} is unsound: ${problem}`);
};

const MAX_CACHED_LEDGERS = 32;

type FileStamp = {
  readonly ino: number;
  readonly size: number;
  readonly mtimeMs: number;
};
type Cached = { readonly stamp: FileStamp; readonly ledger: InventionLedger };

const stampOf = async (path: string): Promise<FileStamp | null> => {
  try {
    const { ino, size, mtimeMs } = await stat(path);
    return { ino, size, mtimeMs };
  } catch {
    return null;
  }
};

const sameStamp = (a: FileStamp, b: FileStamp): boolean =>
  a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;

/** Stores one invention ledger as JSON at `<workspace>/.ia/invention.json`. */
export class InventionLedgerFile {
  readonly #cache = new Map<string, Cached>();
  readonly #readText: (path: string) => Promise<string>;

  /** `readText` is injectable so a test can count disk reads. */
  constructor(
    readText: (path: string) => Promise<string> = (path) =>
      readFile(path, "utf8"),
  ) {
    this.#readText = readText;
  }

  #remember(path: string, entry: Cached): void {
    this.#cache.delete(path);
    this.#cache.set(path, entry);
    while (this.#cache.size > MAX_CACHED_LEDGERS) {
      const oldest = this.#cache.keys().next();
      if (oldest.done === true) break;
      this.#cache.delete(oldest.value);
    }
  }

  /** Reads the ledger, returning null when none has been written yet. An unchanged file (same inode, size and mtime) reuses the parsed ledger. */
  async read(
    workspace: string,
    operation: string,
  ): Promise<Result<InventionLedger | null, AnalysisError>> {
    const path = inventionLedgerPath(workspace);
    const before = await stampOf(path);
    const cached = this.#cache.get(path);
    if (
      before !== null &&
      cached !== undefined &&
      sameStamp(cached.stamp, before)
    )
      return ok(cached.ledger);
    let text: string;
    try {
      text = await this.#readText(path);
    } catch (cause: unknown) {
      this.#cache.delete(path);
      return isMissing(cause)
        ? ok(null)
        : refuse(operation, `Cannot read ledger ${path}: ${errorCode(cause)}`);
    }
    const parsed = parseLedger(text, path, operation);
    if (!parsed.ok) {
      this.#cache.delete(path);
      return parsed;
    }
    // Only cache when the file did not change while it was read.
    const after = await stampOf(path);
    if (before !== null && after !== null && sameStamp(before, after))
      this.#remember(path, { stamp: after, ledger: parsed.value });
    return parsed;
  }

  /** Atomically replaces the ledger; the workspace directory must already exist. */
  async write(
    workspace: string,
    ledger: InventionLedger,
    operation: string,
  ): Promise<Result<null, AnalysisError>> {
    const path = inventionLedgerPath(workspace);
    try {
      if (!(await stat(workspace)).isDirectory()) {
        return refuse(operation, `Workspace ${workspace} is not a directory`);
      }
    } catch (cause: unknown) {
      return refuse(
        operation,
        isMissing(cause)
          ? `Workspace ${workspace} does not exist`
          : `Cannot inspect workspace ${workspace}: ${errorCode(cause)}`,
      );
    }
    try {
      await mkdir(join(workspace, ".ia"), { recursive: true });
      await writeFileAtomic(path, `${JSON.stringify(ledger, null, 2)}\n`, {
        encoding: "utf8",
      });
      const stamp = await stampOf(path);
      if (stamp === null) this.#cache.delete(path);
      else this.#remember(path, { stamp, ledger });
      return ok(null);
    } catch (cause: unknown) {
      this.#cache.delete(path);
      return refuse(
        operation,
        `Cannot write ledger ${path}: ${errorCode(cause)}`,
      );
    }
  }
}
