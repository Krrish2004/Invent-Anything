import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../domain/result.js";
import { countNonBlankLines } from "./InventionBuildFiles.js";

/** One source file found by the scan, with its non-blank line count. */
export interface ScannedSource {
  readonly path: string;
  readonly loc: number;
}

const run = promisify(execFile);
const MAX_FILES = 4000;
const SKIPPED_DIRECTORIES = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
]);
/** `S` and `s` are assembly (`extname` keeps the case). Linker scripts and boot expect files are not source. */
const SOURCE_EXTENSIONS = new Set(
  (
    "ts tsx js jsx mjs cjs mts cts py go rs java kt swift c h cc cpp hpp cs rb " +
    "php lua dart scala m mm sh S s"
  )
    .split(" ")
    .map((extension) => `.${extension}`),
);

/** Git's view of the tree (tracked and untracked, ignored files left out); null outside a repository. */
const gitVisible = async (root: string): Promise<Set<string> | null> => {
  try {
    const { stdout } = await run(
      "git",
      ["ls-files", "-co", "--exclude-standard", "-z"],
      { cwd: root, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 },
    );
    return new Set(stdout.split("\0").filter((path) => path !== ""));
  } catch {
    return null;
  }
};

class TooManyFiles extends Error {}

const walk = async (
  root: string,
  directory: string,
  prefix: string,
  found: ScannedSource[],
): Promise<void> => {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith(".")) continue;
    const relativePath = prefix === "" ? name : `${prefix}/${name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(name)) {
        await walk(root, join(directory, name), relativePath, found);
      }
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(name))) {
      if (found.length >= MAX_FILES) throw new TooManyFiles();
      const text = await readFile(join(root, directory, name), "utf8");
      found.push({ path: relativePath, loc: countNonBlankLines(text) });
    }
  }
};

/** Walks a source tree and lists its source files with non-blank line counts. */
export const scanSourceTree = async (
  root: string,
  operation: string,
): Promise<Result<readonly ScannedSource[], AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  const found: ScannedSource[] = [];
  try {
    if (!(await stat(root)).isDirectory()) {
      return refuse(`Source root "${root}" is not a directory.`);
    }
    await walk(root, "", "", found);
  } catch (cause) {
    if (cause instanceof TooManyFiles) {
      return refuse(
        `Source root "${root}" holds more than ${MAX_FILES} source files.`,
      );
    }
    return refuse(`Could not scan source root "${root}".`);
  }
  const visible = await gitVisible(root);
  return ok(
    visible === null ? found : found.filter((file) => visible.has(file.path)),
  );
};
