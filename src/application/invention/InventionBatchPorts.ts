import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";

/** Probe port for one test command that writes a report file, so a round can run once for many leaves. */
export interface InventionBatchPorts {
  /** Run the command with every `{report}` replaced by a temporary file's path; the report text is null when the file was not written. */
  readonly runReport?: (
    workspace: string,
    command: readonly string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<
    Result<
      { readonly run: InventionTestRun; readonly report: string | null },
      AnalysisError
    >
  >;
}
