import { readFile, writeFile } from "node:fs/promises";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import { generateMutants } from "../domain/invention/inventionMutants.js";
import { err, ok, type Result } from "../domain/result.js";
import { withStagedFiles } from "./InventionFileStage.js";
import { runInventionTest } from "./InventionTestCommand.js";

/** The mutant to re-run: its file, line and operator, as the mutation check reported it. */
export interface MutantRef {
  readonly file: string;
  readonly line: number;
  readonly operator: string;
  /** When given, only the mutant at this column is re-applied; older survivors have none. */
  readonly column?: number;
}

export interface ConfirmOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/** Whether the tests still pass with the mutant applied in place. */
export interface MutantConfirmation {
  readonly survived: boolean;
}

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("survey_invention_tests", { userMessage }));

const ALL = 100_000;

/** Resolve the survivor only after recovery, while this call owns the original bytes. */
export const confirmMutant = async (
  workspace: string,
  mutant: MutantRef,
  command: readonly string[],
  options: ConfirmOptions,
): Promise<Result<MutantConfirmation, AnalysisError>> => {
  const { signal, timeoutMs } = options;
  let original: Buffer | undefined;
  const verify = async (target: string): Promise<boolean> =>
    original === undefined || (await readFile(target)).equals(original);
  return withStagedFiles<MutantConfirmation>(
    workspace,
    [mutant.file],
    async ([target]) => {
      if (target === undefined)
        return refusal(`The mutant file ${mutant.file} could not be staged.`);
      original = await readFile(target);
      const candidates = generateMutants(
        original.toString("utf8"),
        ALL,
        mutant.file,
      ).filter(
        (m) =>
          m.line === mutant.line &&
          m.operator === mutant.operator &&
          (mutant.column === undefined || m.column === mutant.column),
      );
      if (candidates.length === 0)
        return refusal(
          `No mutant ${mutant.operator} on line ${mutant.line}${mutant.column === undefined ? "" : ` column ${mutant.column}`} of ${mutant.file} could be rebuilt.`,
        );
      for (const candidate of candidates) {
        if (signal?.aborted === true)
          return err(
            new AnalysisCancelledError("survey_invention_tests", {
              cause: signal.reason,
            }),
          );
        // Each candidate contains the whole file rebuilt from the same original.
        await writeFile(target, candidate.text);
        const run = await runInventionTest(
          workspace,
          command,
          timeoutMs,
          signal,
        );
        if (!run.ok) return run;
        if (!run.value.timed_out && run.value.exit_code === 0)
          return ok({ survived: true });
      }
      return ok({ survived: false });
    },
    { signal, verify },
  );
};
