import { randomUUID } from "node:crypto";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { InventionBuildFile } from "../domain/invention/inventionLedger.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  prepareOwnedCommand,
  runOwnedCommand,
} from "../process/OwnedCommand.js";
import { measureInventionFiles } from "./InventionBuildFiles.js";

const GIT_TIMEOUT_MS = 15_000;
const MAX_DIFF_BYTES = 16 * 1024 * 1024;
const COMMIT_ID = /^[0-9a-f]{4,64}$/u;

interface GitRun {
  readonly code: number | null | undefined;
  readonly stdout: string;
}

const runGit = async (
  cwd: string,
  args: readonly string[],
  operation: string,
): Promise<Result<GitRun, AnalysisError>> => {
  try {
    await prepareOwnedCommand();
    const spawn = { command: "git", arguments: args, cwd, runId: randomUUID() };
    const result = await runOwnedCommand(
      { ...spawn, expectedCommand: null, sweepTokenOwnedProcesses: true },
      {
        timeoutMs: GIT_TIMEOUT_MS,
        diagnosticBytes: MAX_DIFF_BYTES,
        acceptNonZeroExit: true,
      },
    );
    if (result.stdout.invalidUtf8 || result.diagnosticTruncated)
      throw new Error("Git output was too large or not valid UTF-8.");
    return ok({ code: result.exitCode, stdout: result.stdout.text });
  } catch (cause) {
    const userMessage = "Git could not be run in the workspace.";
    return err(new AnalysisInputError(operation, { userMessage, cause }));
  }
};

/** Returns the HEAD commit id of the workspace's git work tree, or null outside one. */
export const gitBaseCommit = async (
  workspace: string,
  operation: string,
): Promise<Result<string | null, AnalysisError>> => {
  const run = await runGit(
    workspace,
    ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
    operation,
  );
  if (!run.ok) return run;
  const id = run.value.stdout.trim();
  return ok(run.value.code === 0 && COMMIT_ID.test(id) ? id : null);
};

/** Counts the added non-blank lines of a zero-context diff, skipping the file header. */
const addedNonBlankLines = (diff: string): number => {
  let inHunk = false;
  let count = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+") && line.slice(1).trim() !== "")
      count += 1;
  }
  return count;
};

/** Measures edited tracked files by the non-blank lines added since the base commit. */
export const measureEditedFiles = async (
  workspace: string,
  paths: readonly string[],
  baseCommit: string,
  operation: string,
): Promise<Result<readonly InventionBuildFile[], AnalysisError>> => {
  const refuse = (userMessage: string) =>
    err(new AnalysisInputError(operation, { userMessage }));
  if (!COMMIT_ID.test(baseCommit)) {
    return refuse("The base commit is not a valid commit id.");
  }
  const whole = await measureInventionFiles(workspace, paths, operation);
  if (!whole.ok) return whole;
  const files: InventionBuildFile[] = [];
  for (const [index, file] of whole.value.entries()) {
    const spec = `${baseCommit}:./${file.path}`;
    const tracked = await runGit(
      workspace,
      ["cat-file", "-e", spec],
      operation,
    );
    if (!tracked.ok) return tracked;
    if (tracked.value.code !== 0) {
      const given = paths[index] ?? file.path;
      return refuse(
        `${given} did not exist at ${baseCommit}; submit new files in files.`,
      );
    }
    const diff = await runGit(
      workspace,
      [
        "diff",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        baseCommit,
        "--",
        file.path,
      ],
      operation,
    );
    if (!diff.ok) return diff;
    if (diff.value.code !== 0)
      return refuse(`Git could not diff "${file.path}" against ${baseCommit}.`);
    files.push({
      ...file,
      loc: addedNonBlankLines(diff.value.stdout),
      measure: "diff",
    });
  }
  return ok(files);
};
