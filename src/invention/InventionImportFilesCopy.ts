import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import writeFileAtomic from "write-file-atomic";

import { IMPORT_MARKER } from "../domain/invention/inventionImports.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";
import { entryAt } from "./InventionImportFilesFolder.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** One import under work: `from` is the real folder of the nested invention it copies, `dir` the real folder `imports/<name>` of the workspace, and `label` that folder as messages name it. */
export interface ImportPlace {
  readonly name: string;
  readonly from: string;
  readonly dir: string;
  readonly label: string;
}

/** What a copy left: the paths, from the import folder, that the folder must keep, and those of them that were written. */
interface ImportCopies {
  readonly kept: ReadonlySet<string>;
  readonly written: readonly string[];
}

// The bytes of one file to copy and its permission bits.
interface SourceFile {
  readonly bytes: Buffer;
  readonly mode: number;
}

/** The path as the folder names it, with forward slashes, when it is a relative path that stays inside the folder; else null. */
const insideOf = (root: string, path: string): string | null => {
  if (path === "" || isAbsolute(path) || path.includes("\0")) return null;
  const rel = relative(root, resolve(root, path)).split(sep).join("/");
  const outside = rel === "" || rel === ".." || rel.startsWith("../");
  return outside || isAbsolute(rel) ? null : rel;
};

/** The real path of the deepest folder on the way to `path` that can be resolved; null when none can. */
const realAncestor = async (path: string): Promise<string | null> => {
  const real = await realpath(path).catch(() => null);
  if (real !== null) return real;
  const parent = dirname(path);
  return parent === path ? null : realAncestor(parent);
};

/** The bytes of one file of the nested invention, or why it must not be copied. */
const readSource = async (
  place: ImportPlace,
  rel: string,
): Promise<Result<SourceFile, string>> => {
  const named = `File "${rel}" of import "${place.name}"`;
  const source = join(place.from, rel);
  const info = await entryAt(source);
  if (info === null)
    return err(
      `${named} is not in ${place.from}; reverify that invention first.`,
    );
  if (info.isSymbolicLink()) return err(`${named} is a symbolic link.`);
  if (!info.isFile()) return err(`${named} is not a regular file.`);
  if (info.size > MAX_FILE_BYTES) return err(`${named} is larger than 4 MiB.`);
  const real = await realpath(source);
  if (!isPathWithinRoot(place.from, real))
    return err(`${named} resolves outside ${place.from}.`);
  return ok({ bytes: await readFile(real), mode: info.mode & 0o777 });
};

/**
 * Write the bytes to `<dir>/<rel>` unless the file already holds them; true when it wrote. The
 * atomic write follows a link, so a link at the target or on the way to it is refused before any
 * folder is made.
 */
const putCopy = async (
  place: ImportPlace,
  rel: string,
  file: SourceFile,
): Promise<Result<boolean, string>> => {
  const named = `${place.label}/${rel}`;
  const target = join(place.dir, rel);
  const above = await realAncestor(dirname(target));
  if (above === null || !isPathWithinRoot(place.dir, above))
    return err(`${named} passes through a link that leaves ${place.label}.`);
  const there = await entryAt(target);
  if (there?.isSymbolicLink() === true)
    return err(`${named} is a symbolic link.`);
  if (there !== null && !there.isFile())
    return err(`${named} is not a regular file.`);
  const same =
    there !== null &&
    there.size === file.bytes.length &&
    (await readFile(target)).equals(file.bytes);
  if (same) return ok(false);
  await mkdir(dirname(target), { recursive: true });
  await writeFileAtomic(target, file.bytes, { mode: file.mode });
  return ok(true);
};

/**
 * Copy the listed files of the nested invention into the import folder, each only when its bytes
 * differ from what is there. Refused, as one sentence: a path that does not stay inside the
 * nested invention's folder; a file that is missing, larger than 4 MiB, a symbolic link or not a
 * regular file; a source that resolves outside that folder; a target that is a link or lies
 * behind one. The root Makefile is never copied: its place belongs to the marker.
 */
export const copyImportFiles = async (
  place: ImportPlace,
  files: readonly string[],
): Promise<Result<ImportCopies, string>> => {
  const kept = new Set<string>();
  const written: string[] = [];
  for (const path of files) {
    const rel = insideOf(place.from, path);
    if (rel === null)
      return err(
        `File "${path}" of import "${place.name}" is not a path inside ${place.from}.`,
      );
    if (rel === IMPORT_MARKER || kept.has(rel)) continue;
    const file = await readSource(place, rel);
    if (!file.ok) return file;
    const put = await putCopy(place, rel, file.value);
    if (!put.ok) return put;
    kept.add(rel);
    if (put.value) written.push(rel);
  }
  return ok({ kept, written });
};
