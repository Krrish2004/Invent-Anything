import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../domain/result.js";

const run = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const REF = /^[A-Za-z0-9._/@{}~^][A-Za-z0-9._/@{}~^-]*$/u;

const gitLines = async (
  workspace: string,
  args: readonly string[],
): Promise<string[]> => {
  const { stdout } = await run("git", [...args], {
    cwd: workspace,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
  });
  return stdout.split("\n").filter((line) => line !== "");
};

const gitMessage = (cause: unknown): string => {
  const stderr =
    typeof cause === "object" && cause !== null && "stderr" in cause
      ? String(cause.stderr).trim()
      : "";
  if (stderr !== "") return stderr;
  return cause instanceof Error ? cause.message : String(cause);
};

/** Files changed since a git ref, plus unstaged, staged and untracked files; sorted and unique. */
export const changedSinceRef = async (
  workspace: string,
  ref: string,
  operation: string,
): Promise<Result<readonly string[], AnalysisError>> => {
  if (!REF.test(ref) || ref.length > 200)
    return err(
      new AnalysisInputError(operation, {
        userMessage: `"${ref}" is not a usable git ref.`,
      }),
    );
  try {
    const lists = await Promise.all([
      gitLines(workspace, ["diff", "--name-only", ref, "--"]),
      gitLines(workspace, ["diff", "--name-only", "--"]),
      gitLines(workspace, ["diff", "--name-only", "--cached", "--"]),
      gitLines(workspace, ["ls-files", "--others", "--exclude-standard"]),
    ]);
    return ok([...new Set(lists.flat())].sort());
  } catch (cause: unknown) {
    return err(
      new AnalysisInputError(operation, {
        userMessage: `git failed: ${gitMessage(cause)}`,
        cause,
      }),
    );
  }
};
