import { mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { IMPORT_MARKER } from "../domain/invention/inventionImports.js";
import { IMPORTS_DIR } from "../domain/invention/inventionImportsSource.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  copyImportFiles,
  type ImportPlace,
} from "./InventionImportFilesCopy.js";
import {
  entryAt,
  importFolderEntries,
  importFolderProblem,
  isImportName,
} from "./InventionImportFilesFolder.js";

/** The one line of the marker file: a comment, so `make` reads no rule from it. */
const MARKER_TEXT =
  "# IA wrote this folder: read-only copies of another part of the larger invention.\n";

/** One import to write: its name, the absolute folder of the nested invention it copies, and the files to copy with their paths from that folder. */
interface ImportCopy {
  readonly name: string;
  readonly from: string;
  readonly files: readonly string[];
}

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code);
  return cause instanceof Error ? cause.message : String(cause);
};

/** Why the names of the sets cannot be written: one is no import name, or two sets share one. */
const namesProblem = (sets: readonly ImportCopy[]): string | undefined => {
  const seen = new Set<string>();
  for (const { name } of sets) {
    if (!isImportName(name))
      return `Import name "${name}" must be 1 to 64 letters, digits and underscores.`;
    if (seen.has(name)) return `Import "${name}" is listed twice.`;
    seen.add(name);
  }
  return undefined;
};

/** Remove what the import folder holds beyond the kept files and the marker, links too; the paths removed. */
const removeStale = async (
  place: ImportPlace,
  kept: ReadonlySet<string>,
): Promise<string[]> => {
  const stale = (await importFolderEntries(place.dir))
    .map((entry) => entry.path)
    .filter((path) => path !== IMPORT_MARKER && !kept.has(path));
  for (const path of stale) await rm(join(place.dir, path), { force: true });
  return stale;
};

/** True when the nested invention is a part a C or kernel Makefile compiles: it has its own Makefile and a `src` folder. */
const isPart = async (from: string): Promise<boolean> => {
  const makefile = await stat(join(from, IMPORT_MARKER)).catch(() => null);
  const src = await stat(join(from, "src")).catch(() => null);
  return makefile?.isFile() === true && src?.isDirectory() === true;
};

/** Keep the marker when the nested invention is a part and remove it when it is not; true when the folder changed. */
const syncMarker = async (place: ImportPlace): Promise<boolean> => {
  const path = join(place.dir, IMPORT_MARKER);
  const there = await entryAt(path);
  if (!(await isPart(place.from))) {
    if (there !== null) await rm(path, { force: true });
    return there !== null;
  }
  const marked =
    there?.isFile() === true && (await readFile(path, "utf8")) === MARKER_TEXT;
  if (marked) return false;
  // The atomic write follows a link, so a link in the marker's place goes first.
  if (there?.isSymbolicLink() === true) await rm(path, { force: true });
  await writeFileAtomic(path, MARKER_TEXT, { encoding: "utf8" });
  return true;
};

/** Write one import into the workspace at `root`; the workspace paths written or removed. */
const writeSet = async (
  root: string,
  set: ImportCopy,
): Promise<Result<string[], string>> => {
  const { name } = set;
  const label = `${IMPORTS_DIR}/${name}`;
  if (!isAbsolute(set.from))
    return err(
      `The folder of import "${name}" must be an absolute path, but "${set.from}" is not.`,
    );
  const from = await realpath(set.from).catch(() => null);
  if (from === null)
    return err(
      `The folder of import "${name}", ${set.from}, cannot be opened.`,
    );
  const problem = await importFolderProblem(root, name);
  if (problem !== undefined) return err(problem);
  const dir = join(root, IMPORTS_DIR, name);
  await mkdir(dir, { recursive: true });
  const place: ImportPlace = { name, from, dir, label };
  const copied = await copyImportFiles(place, set.files);
  if (!copied.ok) return copied;
  const removed = await removeStale(place, copied.value.kept);
  const marker = (await syncMarker(place)) ? [IMPORT_MARKER] : [];
  const changed = [...copied.value.written, ...removed, ...marker];
  return ok(changed.map((path) => `${label}/${path}`));
};

/**
 * Writes each import into `<workspace>/imports/<name>/`: every listed file of the nested invention
 * in `from` is copied, atomically and only when its bytes differ, and what the folder holds beyond
 * the list is removed. When that nested invention has its own Makefile and a `src` folder, the
 * import folder keeps a Makefile of one comment line: a C or kernel Makefile compiles a folder one
 * or two levels down that has a Makefile and `src`, so the tests of this workspace link the import,
 * while the parent, three levels up, does not compile it a second time. The value is the workspace
 * paths written or removed, sorted. Refused: a name that is no import name or is listed twice, a
 * folder that is not absolute or cannot be opened, a path or a file that leaves it, and a symbolic
 * link at `imports`, at `imports/<name>`, at a file or on the way to one. A refusal can leave the
 * sets before it written; the next call completes the rest. Nothing here throws.
 */
export const materializeInventionImports = async (
  workspace: string,
  sets: readonly ImportCopy[],
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));
  const named = namesProblem(sets);
  if (named !== undefined) return refuse(named);
  try {
    const root = await realpath(workspace);
    const changed: string[] = [];
    for (const set of sets) {
      const done = await writeSet(root, set);
      if (!done.ok) return refuse(done.error);
      changed.push(...done.value);
    }
    return ok(changed.sort());
  } catch (cause: unknown) {
    return refuse(
      `Cannot write the imports of workspace ${workspace}: ${errorCode(cause)}`,
    );
  }
};
