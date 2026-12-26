import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import type {
  InventionMutationRun,
  InventionSandbox,
} from "./InventionProbeResults.js";

/** Workspace checks that stage or mutate files and their isolated workspaces. */
export interface InventionVerificationPorts {
  // oxlint-disable-next-line eslint/max-params -- the node contract fixes five parameters
  readonly redCheck?: (
    workspace: string,
    files: readonly string[],
    command: readonly string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<Result<InventionTestRun, AnalysisError>>;
  /** Run the tests once per small mutation of the files; originals always restored. */
  readonly mutationCheck?: (
    workspace: string,
    files: readonly string[],
    command: readonly string[],
    options: {
      readonly timeoutMs: number;
      readonly maxMutants: number;
      readonly signal?: AbortSignal;
    },
  ) => Promise<Result<InventionMutationRun, AnalysisError>>;
  /** Re-run one surviving mutant in place in the workspace; the file is always restored. */
  readonly confirmMutant?: (
    workspace: string,
    mutant: {
      readonly file: string;
      readonly line: number;
      readonly operator: string;
      /** When given, only the mutant at this column is re-applied. */
      readonly column?: number;
    },
    command: readonly string[],
    options: { readonly timeoutMs: number; readonly signal?: AbortSignal },
  ) => Promise<Result<{ readonly survived: boolean }, AnalysisError>>;
  /** Copy the workspace to a temporary root for checks that change files. */
  readonly sandbox?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<InventionSandbox, AnalysisError>>;
}
