import { createHash } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";
import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import type {
  InventionNoPin,
  InventionPin,
} from "../domain/invention/inventionExisting.js";
import {
  IMPORT_MARKER,
  importDigest,
} from "../domain/invention/inventionImports.js";
import {
  IMPORTS_DIR,
  inventionImportSourceSchema,
  type InventionImportSource,
} from "../domain/invention/inventionImportsSource.js";

// The import folder `imports/<name>` as it is on disk: what it holds, whether it is a plain
// folder, and its pin. InventionImportFiles.ts writes it; this file only reads.

/** One entry below an import folder that is not a folder itself: its path from the import folder, and whether it is a regular file (a link is not). */
interface ImportEntry {
  readonly path: string;
  readonly regular: boolean;
}

/** What is at the path, a link not followed; null when nothing can be read there. */
export const entryAt = (path: string): Promise<Stats | null> =>
  lstat(path).catch(() => null);

/** True for a name an import folder may have: the rule of the source schema. */
export const isImportName = (name: string): boolean =>
  inventionImportSourceSchema.shape.name.safeParse(name).success;

/**
 * Why `imports` or `imports/<name>` of the workspace at `root` is not a plain folder, as one
 * sentence; undefined when each is a folder or is not there yet. A symbolic link in either place
 * could lead a write or a read out of the workspace.
 */
export const importFolderProblem = async (
  root: string,
  name: string,
): Promise<string | undefined> => {
  for (const folder of [IMPORTS_DIR, `${IMPORTS_DIR}/${name}`]) {
    const there = await entryAt(join(root, folder));
    if (there === null) continue;
    if (there.isSymbolicLink())
      return `${folder} is a symbolic link; an import is a plain folder of the workspace.`;
    if (!there.isDirectory()) return `${folder} is not a folder.`;
  }
  return undefined;
};

/** Everything below the folder that is not a folder itself; a link is listed, never followed. */
export const importFolderEntries = async (
  dir: string,
  below = "",
): Promise<ImportEntry[]> => {
  const entries = await readdir(join(dir, below), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry): Promise<ImportEntry[]> => {
      const path = below === "" ? entry.name : `${below}/${entry.name}`;
      if (entry.isDirectory()) return importFolderEntries(dir, path);
      return [{ path, regular: entry.isFile() }];
    }),
  );
  return nested.flat();
};

const digestOf = async (path: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
};

/**
 * import: the pin of the copies under `imports/<name>/`. The digest is `importDigest` over every
 * regular file below the folder, with its path from the folder; a link is not counted, and
 * neither is the marker file at the root. So the pin equals the digest of the set the parent
 * wrote while nobody changed the copies. A folder that is missing or holds no file gives a detail
 * that says who writes it. Nothing is written.
 */
export const importPin = async (
  workspace: string,
  source: InventionImportSource,
): Promise<InventionPin | InventionNoPin> => {
  const { name } = source;
  if (!isImportName(name))
    return { detail: `"${name}" is not a name an import can have` };
  const label = `${IMPORTS_DIR}/${name}`;
  const absent = {
    detail: `${label} is not there; the parent invention writes it when it builds this one`,
  };
  const root = await realpath(workspace).catch(() => null);
  if (root === null) return absent;
  const problem = await importFolderProblem(root, name);
  if (problem !== undefined) return { detail: problem };
  const dir = join(root, IMPORTS_DIR, name);
  if ((await entryAt(dir)) === null) return absent;
  const entries = await importFolderEntries(dir);
  const paths = entries
    .filter((entry) => entry.regular && entry.path !== IMPORT_MARKER)
    .map((entry) => entry.path);
  if (paths.length === 0) return absent;
  const files: { path: string; sha256: string }[] = [];
  for (const path of paths.sort())
    files.push({ path, sha256: await digestOf(join(dir, path)) });
  return {
    digest: importDigest(files),
    detail: `import ${name}: ${files.length} files`,
  };
};
