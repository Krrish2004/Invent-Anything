import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import writeFileAtomic from "write-file-atomic";
import type { z } from "zod";
import { readImmutableEvidenceBundle } from "../EvidenceBundleFiles.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { digestCanonicalValue } from "../../domain/canonicalDigest.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  projectRecords,
  type ProjectRecords,
} from "../../domain/invention/projectRecords.js";
import { safeParseJson } from "../../domain/safeJson.js";
import type { Result } from "../../domain/result.js";
import { InventionLedgerFile } from "../../invention/InventionLedgerFile.js";
import {
  linkIfFree,
  withLedgerLock,
} from "../../invention/InventionLedgerLock.js";

export const OPERATION = "project_operations";
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const codeOf = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? cause.code
    : undefined;

export const projectValue = <T>(result: Result<T, AnalysisError>): T => {
  if (!result.ok)
    throw new Error(result.error.userMessage ?? result.error.message, {
      cause: result.error,
    });
  return result.value;
};

const fileInfo = async (path: string) => {
  try {
    return await lstat(path);
  } catch (cause) {
    if (codeOf(cause) === "ENOENT") return undefined;
    throw cause;
  }
};

export const plainDirectory = async (path: string, create = false) => {
  if (create) {
    try {
      await mkdir(path);
    } catch (cause) {
      if (codeOf(cause) !== "EEXIST") throw cause;
    }
  }
  const info = await fileInfo(path);
  if (info !== undefined && !info.isDirectory())
    throw new Error(`Expected a regular directory at ${path}.`);
  return path;
};

export const projectRoot = async (workspace: string) => {
  const root = await realpath(workspace);
  if (!(await lstat(root)).isDirectory())
    throw new Error(`Workspace is not a directory: ${workspace}.`);
  await plainDirectory(join(root, ".ia"));
  return root;
};

export const plainFile = async (path: string) => {
  const info = await fileInfo(path);
  if (info !== undefined && (!info.isFile() || info.size > MAX_FILE_BYTES))
    throw new Error(`Expected a regular file up to 16 MiB at ${path}.`);
  return info;
};

export const readProjectJson = async (
  path: string,
  signal: AbortSignal,
): Promise<unknown> => {
  const info = await plainFile(path);
  if (info === undefined) return undefined;
  const text = await readFile(path, { encoding: "utf8", signal });
  if (Buffer.byteLength(text) > MAX_FILE_BYTES)
    throw new Error(`Project record exceeds the file limit at ${path}.`);
  const parsed = safeParseJson(text);
  if (!parsed.ok) throw new Error(`Invalid JSON in ${path}: ${parsed.error}`);
  return parsed.value;
};

const json = (value: unknown): string => {
  const bytes = JSON.stringify(value) + "\n";
  if (Buffer.byteLength(bytes) > MAX_FILE_BYTES)
    throw new Error(
      "Project record exceeds 16 MiB. Export smaller REA evidence bundles and attach only relevant evidence.",
    );
  return bytes;
};

export const writeProjectJson = async (
  path: string,
  value: unknown,
  signal: AbortSignal,
) => {
  await plainFile(path);
  signal.throwIfAborted();
  await writeFileAtomic(path, json(value), { mode: 0o600 });
};

/** Publish complete bytes exactly once. Identical persisted imports can be reused safely. */
export const publishProjectJson = async (
  path: string,
  value: unknown,
  signal: AbortSignal,
) => {
  const bytes = json(value);
  await plainDirectory(dirname(path));
  const draft = join(dirname(path), `.ia-project-${randomUUID()}.tmp`);
  signal.throwIfAborted();
  await writeFile(draft, bytes, { flag: "wx", mode: 0o600 });
  try {
    signal.throwIfAborted();
    if (await linkIfFree(draft, path)) return;
    const found = await readProjectJson(path, signal);
    if (
      found === undefined ||
      digestCanonicalValue(found) !== digestCanonicalValue(value)
    )
      throw new Error(
        `The destination already contains a different file: ${path}. Use a new path.`,
      );
  } finally {
    await unlink(draft);
  }
};

const recordsPath = (root: string) => join(root, ".ia", "project-records.json");
export const sessionPath = (root: string) =>
  join(root, ".ia", "project-session.json");

export const projectArchivePath = async (
  root: string,
  id: string,
  create = false,
) =>
  join(
    await plainDirectory(join(root, ".ia", "project-bundles"), create),
    `${id}.json`,
  );

export const projectEvidencePath = async (
  root: string,
  id: string,
  create = false,
) =>
  join(
    await plainDirectory(join(root, ".ia", "project-evidence"), create),
    `${id}.json`,
  );

export const loadProjectLedger = async (
  root: string,
): Promise<InventionLedger> => {
  await plainFile(join(root, ".ia", "invention.json"));
  const ledger = projectValue(
    await new InventionLedgerFile().read(root, OPERATION),
  );
  if (ledger === null)
    throw new Error(
      "Start an IA project in this workspace before recording project state.",
    );
  return ledger;
};

export const loadProjectRecords = async (
  root: string,
  signal: AbortSignal,
): Promise<ProjectRecords> => {
  const raw = await readProjectJson(recordsPath(root), signal);
  return raw === undefined
    ? {
        version: 1,
        record_revision: 0,
        requirement_versions: [],
        unknowns: [],
        checkpoints: [],
        attachments: [],
      }
    : projectRecords.parse(raw);
};

export const latestRequirements = (records: ProjectRecords) =>
  records.requirement_versions.at(-1);

export const checkExpected = (
  actual: number,
  expected: number | undefined,
  kind = "ledger",
) => {
  if (expected !== undefined && actual !== expected)
    throw new Error(
      `The ${kind} revision is ${actual}, expected ${expected}. Review the current revision and retry.`,
    );
};

export const lockedProject = async <T>(
  root: string,
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> => {
  signal.throwIfAborted();
  return projectValue(
    await withLedgerLock(root, OPERATION, async () => {
      signal.throwIfAborted();
      return task();
    }),
  );
};

export const saveProjectRecords = async (
  root: string,
  records: ProjectRecords,
  signal: AbortSignal,
) => {
  const revised = projectRecords.parse({
    ...records,
    record_revision: records.record_revision + 1,
  });
  await writeProjectJson(recordsPath(root), revised, signal);
  return revised.record_revision;
};

export const readReaBundle = async (path: string, signal: AbortSignal) => {
  if (!(await plainFile(path)))
    throw new Error(`Supply an exported REA evidence bundle at ${path}.`);
  return projectValue(
    await readImmutableEvidenceBundle(path, signal, undefined, OPERATION),
  );
};

export const mapById = <T extends { id: string }>(rows: readonly T[]) =>
  new Map(rows.map((row) => [row.id, row]));

export const requireUnique = (values: readonly string[], label: string) => {
  if (new Set(values).size !== values.length)
    throw new Error(`${label} contain duplicates.`);
};

export const requireLinks = (
  values: readonly string[],
  known: ReadonlySet<string> | ReadonlyMap<string, unknown>,
  label: string,
) => {
  const missing = values.filter((value) => !known.has(value));
  if (missing.length > 0)
    throw new Error(`Unknown ${label}: ${[...new Set(missing)].join(", ")}.`);
};

export interface ProjectOperation {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: z.ZodObject;
  readonly readOnly: boolean;
  readonly run: (
    input: unknown,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>;
}

// oxlint-disable-next-line eslint/max-params -- pair each public contract and mode with its typed implementation
export const projectOperation = <Schema extends z.ZodObject>(
  name: string,
  description: string,
  inputSchema: Schema,
  readOnly: boolean,
  run: (
    input: z.output<Schema>,
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>,
): ProjectOperation => ({
  name,
  description,
  inputSchema,
  readOnly,
  run: async (input, signal) => {
    const parsed = inputSchema.parse(input);
    signal.throwIfAborted();
    return run(parsed, signal);
  },
});
