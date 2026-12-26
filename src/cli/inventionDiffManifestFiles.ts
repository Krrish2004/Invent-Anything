import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";

import {
  formatManifestProblems,
  manifestProblems,
  parseDiffManifest,
} from "../domain/invention/inventionDiffManifest.js";
import { err, ok, type Result } from "../domain/result.js";

/** The largest manifest file that is read; a manifest of 50000 files is far smaller. */
const MANIFEST_MAX_BYTES = 16 * 1024 * 1024;
/** How many listed files are hashed at the same time. */
const HASHES_AT_ONCE = 4;

/** The manifest's text, or the problem that stops the check: no regular file there, or too large a one. */
const readText = async (path: string): Promise<Result<string, string>> => {
  try {
    const found = await stat(path);
    if (!found.isFile()) return err("cannot be read");
    if (found.size > MANIFEST_MAX_BYTES)
      return err(`is larger than ${MANIFEST_MAX_BYTES} bytes`);
    return ok(await readFile(path, "utf8"));
  } catch {
    return err("cannot be read");
  }
};

/** The sha256 of a regular file, read as a stream; null when it is missing, unreadable or not a regular file. */
const digestOf = async (path: string): Promise<string | null> => {
  try {
    if (!(await stat(path)).isFile()) return null;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest("hex");
  } catch {
    return null;
  }
};

/** The sha256 of every listed file on disk, or null, by its listed path. */
const hashListed = async (
  folder: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, string | null>> => {
  const actual = new Map<string, string | null>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < paths.length) {
      const path = paths[next];
      next += 1;
      if (path !== undefined)
        actual.set(path, await digestOf(resolve(folder, path)));
    }
  };
  await Promise.all(Array.from({ length: HASHES_AT_ONCE }, worker));
  return actual;
};

interface UsedPaths {
  /** The used files inside the manifest's folder, as paths in the form of the manifest. */
  readonly inside: readonly string[];
  /** One problem for each used file outside the manifest's folder. */
  readonly outside: readonly string[];
}

const usedPaths = (folder: string, used: readonly string[]): UsedPaths => {
  const inside: string[] = [];
  const outside: string[] = [];
  for (const file of new Set(used)) {
    const path = relative(folder, file).split(sep).join("/");
    // A name such as `..notes` only starts with two dots; `..` and `../x` leave the folder.
    if (path === ".." || path.startsWith("../") || isAbsolute(path))
      outside.push(`${file} is outside the manifest's folder`);
    else inside.push(path);
  }
  return { inside, outside };
};

/**
 * Check a suite against its sha256 manifest, before any case runs: null when the manifest holds,
 * else the text to print (`FAILED manifest <manifestPath>: <problem>` lines and a count). Every
 * file the manifest lists must be a regular file with the listed sha256, and every used file must
 * be listed, so an edited file, a removed case and an added case all fail. `manifestPath` and
 * `used` are paths relative to the current directory; the paths in the manifest are relative to
 * the manifest's folder. Problems come in this order: the listed files in manifest order, the used
 * files that are not listed, the used files outside the manifest's folder. A manifest that cannot
 * be read or parsed, or that lists itself, is the single problem. It never rejects.
 */
export const checkDiffManifest = async (
  manifestPath: string,
  used: readonly string[],
): Promise<string | null> => {
  const text = await readText(manifestPath);
  if (!text.ok) return formatManifestProblems([text.error], manifestPath);
  const manifest = parseDiffManifest(text.value);
  if (!manifest.ok)
    return formatManifestProblems([manifest.error], manifestPath);
  // No file holds its own sum: such a line would fail as an edited file that nothing can restore.
  const own = basename(manifestPath);
  if (manifest.value.has(own))
    return formatManifestProblems(
      [`lists itself as ${own}; make it again without that line`],
      manifestPath,
    );
  const folder = dirname(manifestPath);
  const actual = await hashListed(folder, [...manifest.value.keys()]);
  const { inside, outside } = usedPaths(folder, used);
  const problems = [
    ...manifestProblems(manifest.value, actual, inside),
    ...outside,
  ];
  return problems.length === 0
    ? null
    : formatManifestProblems(problems, manifestPath);
};
