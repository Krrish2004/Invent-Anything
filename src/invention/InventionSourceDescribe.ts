import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

import type { InventionSourceDescription } from "../application/invention/InventionBuildChanges.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { languageOf } from "../domain/invention/inventionLanguageImports.js";
import {
  exportDocs,
  fileDoc,
} from "../domain/invention/inventionSourceDocs.js";
import { isPathWithinRoot } from "../domain/localPath.js";
import { err, ok, type Result } from "../domain/result.js";
import { scanInventionImports } from "./InventionImportScan.js";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_DIRECTORY_FILES = 64;
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".ia", "dist"]);

const toPosix = (root: string, real: string): string =>
  relative(root, real).split(sep).join("/");

/** Source files below a directory, sorted by path, skipping vendored and build folders. */
const sourceFilesUnder = async (
  root: string,
  directory: string,
): Promise<string[]> => {
  const found: string[] = [];
  const visit = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) await visit(path);
      } else if (entry.isFile()) {
        const reported = toPosix(root, path);
        if (languageOf(reported) !== null) found.push(reported);
      }
    }
  };
  await visit(directory);
  return found.sort().slice(0, MAX_DIRECTORY_FILES);
};

/** Read the doc comment, documented exports and internal imports of each named source file or directory of source files. */
export const describeInventionSource = async (
  workspace: string,
  paths: readonly string[],
  operation: string,
): Promise<Result<readonly InventionSourceDescription[], AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const files: string[] = [];
  let current = workspace;
  try {
    const root = await realpath(workspace);
    for (const path of paths) {
      current = path;
      const real = await realpath(resolve(root, path));
      if (!isPathWithinRoot(root, real))
        return refuse(`File "${path}" resolves outside the workspace.`);
      const info = await stat(real);
      if (info.isDirectory())
        files.push(...(await sourceFilesUnder(root, real)));
      else if (info.isFile() && info.size <= MAX_FILE_BYTES)
        files.push(toPosix(root, real));
      else return refuse(`File "${path}" is not a readable source file.`);
    }
    const unique = [...new Set(files)];
    const scanned = await scanInventionImports(workspace, unique, operation);
    if (!scanned.ok) return scanned;
    const described: InventionSourceDescription[] = [];
    for (const path of unique) {
      current = path;
      const text = await readFile(resolve(root, path), "utf8");
      const language = languageOf(path);
      described.push({
        path,
        doc: fileDoc(language, text),
        exports: exportDocs(language, text),
        imports: scanned.value.get(path) ?? [],
      });
    }
    return ok(described);
  } catch {
    return refuse(`Could not describe the source at "${current}".`);
  }
};
