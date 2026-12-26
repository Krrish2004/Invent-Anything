import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";

import writeFileAtomic from "write-file-atomic";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** Read errors that mean no file is at the path any more: it was deleted, or a folder took its place. */
const GONE = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);

type Paths = Promise<Result<readonly string[], AnalysisError>>;

/** The bytes of some workspace files as they were when the snapshot was taken. */
interface FileSnapshot {
  /** Rewrite every remembered file, or only those named, that differs now or was deleted; the paths rewritten, sorted. */
  readonly restore: (only?: readonly string[]) => Paths;
  /** The remembered files that differ now or were deleted, sorted; writes nothing. */
  readonly changed: () => Paths;
}

/** One remembered file: its workspace path, where it is, what it held and its permission bits. */
interface Remembered {
  readonly path: string;
  readonly target: string;
  readonly bytes: Buffer;
  readonly mode: number;
}

const errorCode = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : "UNKNOWN";

/** The path as the workspace names it: relative, with forward slashes. */
const nameOf = (root: string, path: string): string =>
  relative(root, resolve(root, path)).split(sep).join("/");

/** Read one file to remember: null when it does not exist, the refusal when it must not be kept. */
const remember = async (
  root: string,
  path: string,
): Promise<Result<Remembered | null, string>> => {
  const target = resolve(root, path);
  const outside = err(`File "${path}" resolves outside the workspace.`);
  if (!isPathWithinRoot(root, target)) return outside;
  let real: string;
  try {
    real = await realpath(target);
  } catch (cause) {
    if (errorCode(cause) === "ENOENT") return ok(null);
    throw cause;
  }
  if (!isPathWithinRoot(root, real)) return outside;
  const info = await stat(real);
  if (!info.isFile()) return err(`Path "${path}" is not a regular file.`);
  if (info.size > MAX_FILE_BYTES)
    return err(`File "${path}" is larger than 4 MiB.`);
  return ok({
    path: nameOf(root, path),
    target,
    bytes: await readFile(real),
    mode: info.mode & 0o777,
  });
};

/**
 * True when the file no longer holds the remembered bytes, or is gone. What is at the path now is
 * read only when it is a regular file of the remembered size: a pipe, a device or a file of another
 * length differs without being read, so nothing large is loaded and no read waits without end.
 */
const differs = async (file: Remembered): Promise<boolean> => {
  try {
    const info = await stat(file.target);
    if (!info.isFile() || info.size !== file.bytes.length) return true;
    return !(await readFile(file.target)).equals(file.bytes);
  } catch (cause) {
    if (GONE.has(errorCode(cause))) return true;
    throw cause;
  }
};

/** The real path of the nearest existing folder above the path. */
const nearestFolder = async (path: string): Promise<string> => {
  const parent = dirname(path);
  try {
    return await realpath(parent);
  } catch (cause) {
    if (errorCode(cause) !== "ENOENT" || parent === path) throw cause;
    return nearestFolder(parent);
  }
};

/**
 * Write a remembered file back when it differs now; true when it was written. The write follows a
 * link, so a link or folder put in the way since the snapshot must not lead it out of the
 * workspace: such a file is refused. The folders above it are checked before any folder is made,
 * so no folder is made behind a link that took a parent folder's place.
 */
const putBack = async (
  root: string,
  file: Remembered,
): Promise<Result<boolean, string>> => {
  if (!(await differs(file))) return ok(false);
  const outside = err(`"${file.path}" (it now leads outside the workspace)`);
  const above = await nearestFolder(file.target);
  if (!isPathWithinRoot(root, above)) return outside;
  const folder = dirname(file.target);
  await mkdir(folder, { recursive: true });
  const real = await realpath(file.target).catch(() => realpath(folder));
  if (!isPathWithinRoot(root, real)) return outside;
  await writeFileAtomic(file.target, file.bytes, { mode: file.mode });
  return ok(true);
};

/** Put back each of the files that differs; every file is tried, and the failures are named together. */
const restoreFiles = async (
  root: string,
  files: readonly Remembered[],
): Promise<Result<readonly string[], string>> => {
  const written: string[] = [];
  const failed: string[] = [];
  for (const file of files) {
    try {
      const put = await putBack(root, file);
      if (!put.ok) failed.push(put.error);
      else if (put.value) written.push(file.path);
    } catch (cause) {
      failed.push(`"${file.path}" (error ${errorCode(cause)})`);
    }
  }
  return failed.length === 0
    ? ok(written.sort())
    : err(`Could not restore ${failed.join(", ")}.`);
};

/** The remembered files that differ now, sorted. */
const changedFiles = async (
  files: readonly Remembered[],
): Promise<Result<readonly string[], string>> => {
  const changed: string[] = [];
  for (const file of files) {
    try {
      if (await differs(file)) changed.push(file.path);
    } catch (cause) {
      return err(`Could not read "${file.path}" (error ${errorCode(cause)}).`);
    }
  }
  return ok(changed.sort());
};

/**
 * Keeps in memory the bytes of the listed workspace files, each path once, so that they can be put
 * back or compared later. A path that resolves outside the workspace, is not a regular file or is
 * larger than 4 MiB is refused. A file that does not exist is not remembered: `restore` leaves it
 * alone and `changed` never lists it, also when it exists by then. `restore` rewrites atomically,
 * with the file's folder and its permission bits. Nothing here throws.
 */
export const snapshotInventionFiles = async (
  workspace: string,
  paths: readonly string[],
  operation: string,
): Promise<Result<FileSnapshot, AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));
  const answer = (result: Result<readonly string[], string>) =>
    result.ok ? result : refuse(result.error);
  let current = workspace;
  try {
    const root = await realpath(workspace);
    const kept = new Map<string, Remembered>();
    for (const path of new Set(paths)) {
      current = path;
      const file = await remember(root, path);
      if (!file.ok) return refuse(file.error);
      if (file.value !== null) kept.set(file.value.path, file.value);
    }
    const files = [...kept.values()];
    return ok({
      restore: async (only?: readonly string[]) => {
        const named = only?.map((path) => nameOf(root, path));
        const wanted =
          named === undefined
            ? files
            : files.filter((file) => named.includes(file.path));
        return answer(await restoreFiles(root, wanted));
      },
      changed: async () => answer(await changedFiles(files)),
    });
  } catch (cause) {
    return refuse(
      `Could not snapshot "${current}" (error ${errorCode(cause)}).`,
    );
  }
};
