import { writeFile } from "node:fs/promises";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import type { InventionTestRun } from "../domain/invention/inventionResults.js";
import type { Result } from "../domain/result.js";
import {
  restoreInterruptedStage,
  withStagedFiles,
} from "./InventionFileStage.js";
import { runInventionTest } from "./InventionTestCommand.js";

/** Copy back the files of a red check that was cut off, then clear its backups and marker; returns how many files were restored. */
export const restoreInterruptedRedCheck = restoreInterruptedStage;

/** Return the raw test run against empty stubs after restoring the implementation. */
// oxlint-disable-next-line eslint/max-params -- the node contract fixes five parameters
export const runRedCheck = async (
  workspace: string,
  files: readonly string[],
  command: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Result<InventionTestRun, AnalysisError>> =>
  withStagedFiles(
    workspace,
    files,
    async (targets) => {
      for (const target of targets) await writeFile(target, "");
      return runInventionTest(workspace, command, timeoutMs, signal);
    },
    { signal },
  );
