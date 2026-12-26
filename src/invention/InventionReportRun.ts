import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisCancelledError } from "../domain/analysisErrorCore.js";
import type { InventionTestRun } from "../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../domain/result.js";
import { runInventionTest } from "./InventionTestCommand.js";

const PLACEHOLDER = "{report}";

/**
 * Run a test command whose arguments name a report file. Every literal
 * `{report}` is replaced by the path of a temporary file; the command runs as
 * `runInventionTest` runs it (no shell, timeout, output tail); the report text
 * is returned (null when the file is missing) and the file is deleted.
 */
export const runInventionReport = async (
  workspace: string,
  command: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<
  Result<{ run: InventionTestRun; report: string | null }, AnalysisError>
> => {
  const directory = await mkdtemp(join(tmpdir(), "ia-report-"));
  const path = join(directory, "report");
  let completed: { run: InventionTestRun; report: string | null };
  try {
    const run = await runInventionTest(
      workspace,
      command.map((part) => part.replaceAll(PLACEHOLDER, path)),
      timeoutMs,
      signal,
    );
    if (!run.ok) return run;
    const report = await readFile(path, "utf8").catch(() => null);
    completed = { run: run.value, report };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  if (signal?.aborted === true)
    return err(
      new AnalysisCancelledError("submit_invention_build", {
        cause: signal.reason,
      }),
    );
  return ok(completed);
};
