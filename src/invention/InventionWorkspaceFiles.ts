import { execFile } from "node:child_process";
import { lstat, readdir, realpath, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../domain/result.js";

const run = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const SKIPPED = new Set(["node_modules", ".git", ".ia"]);

const inIa = (path: string): boolean =>
  path === ".ia" || path.startsWith(".ia/");

const gitFiles = async (workspace: string): Promise<string[] | null> => {
  try {
    const { stdout } = await run(
      "git",
      ["ls-files", "-co", "--exclude-standard", "-z"],
      { cwd: workspace, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER },
    );
    return stdout.split("\0").filter((path) => path !== "");
  } catch {
    return null;
  }
};

const walk = async (root: string, dir: string): Promise<string[]> => {
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory())
        return SKIPPED.has(entry.name) ? [] : walk(root, path);
      return entry.isFile() ? [path] : [];
    }),
  );
  return nested.flat();
};

/** Lists the workspace's files, sorted: git's tracked plus untracked view without ignored files, else a walk; never `.ia/`. */
export const listWorkspaceFiles = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  try {
    const files = (await gitFiles(workspace)) ?? (await walk(workspace, ""));
    return ok([...new Set(files.filter((path) => !inIa(path)))].sort());
  } catch (cause: unknown) {
    const userMessage = `Cannot list the files of workspace ${workspace}.`;
    return err(new AnalysisInputError(operation, { userMessage, cause }));
  }
};

const refusal = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

/** The workspace-relative path when `path` is a plain file path inside the workspace and outside `.ia/`, else null. */
const insidePath = (root: string, path: string): string | null => {
  if (path === "" || isAbsolute(path) || path.includes("\0")) return null;
  const rel = relative(root, resolve(root, path)).split("\\").join("/");
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || inIa(rel))
    return null;
  return rel;
};

/**
 * Removes the files; refuses the whole call, removing nothing, when any path is outside the
 * workspace, under `.ia/`, or reaches outside through a symbolic link. Missing files are skipped.
 * Returns the paths it removed.
 */
export const removeWorkspaceFiles = async (
  workspace: string,
  paths: readonly string[],
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  const root = resolve(workspace);
  const relatives: string[] = [];
  for (const path of paths) {
    const rel = insidePath(root, path);
    if (rel === null)
      return refusal(
        operation,
        `Refusing to remove "${path}": it is outside the workspace or under .ia/.`,
      );
    relatives.push(rel);
  }
  try {
    const realRoot = await realpath(root);
    const removed: string[] = [];
    for (const rel of relatives) {
      const parent = await realpath(dirname(join(root, rel))).catch(() => null);
      if (parent === null) continue;
      if (relative(realRoot, parent).startsWith(".."))
        return refusal(
          operation,
          `Refusing to remove "${rel}": it leaves the workspace.`,
        );
      const target = join(root, rel);
      if ((await lstat(target).catch(() => null)) === null) continue;
      await rm(target, { force: true });
      removed.push(rel);
    }
    return ok(removed);
  } catch (cause: unknown) {
    return err(
      new AnalysisInputError(operation, {
        userMessage: `Cannot remove files of workspace ${workspace}.`,
        cause,
      }),
    );
  }
};
