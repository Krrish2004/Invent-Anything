import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { isTestFile } from "../domain/invention/inventionTestDiscovery.js";
import { err, ok, type Result } from "../domain/result.js";

const run = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const SKIPPED = new Set(["node_modules", ".git", ".ia", "dist"]);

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

/** Lists every test file of the workspace, sorted: git's view, else a walk skipping node_modules, .git, .ia and dist. */
export const listInventionTests = async (
  workspace: string,
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  try {
    const files = (await gitFiles(workspace)) ?? (await walk(workspace, ""));
    return ok([...new Set(files.filter(isTestFile))].sort());
  } catch (cause: unknown) {
    const userMessage = `Cannot list the tests of workspace ${workspace}.`;
    return err(new AnalysisInputError(operation, { userMessage, cause }));
  }
};
