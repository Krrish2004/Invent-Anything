import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { ok, type Result } from "../../domain/result.js";
import type { NodeSurvey } from "./InventionSurveyResume.js";

const reasonOf = (error: unknown): string => {
  const text =
    error instanceof Error
      ? error.message
      : String((error as AnalysisError | undefined)?.message ?? error);
  return ((error as AnalysisError | undefined)?.userMessage ?? text).replaceAll(
    /\s+/gu,
    " ",
  );
};

/** A node that could not be surveyed: no score, weak, and a limitation naming why. */
export const unsurveyed = (id: string, error: unknown): NodeSurvey => ({
  row: { node_id: id, mutants: 0, killed: 0, score: null, weak: true },
  brief: null,
  limitations: [`Node ${id} could not be surveyed: ${reasonOf(error)}`],
});

/** Run one node's survey; a throw or error (not a cancellation) becomes an unsurveyed node so the survey goes on. */
export const survivingFailure = async <T extends NodeSurvey>(
  id: string,
  run: () => Promise<Result<T, AnalysisError>>,
  signal?: AbortSignal,
): Promise<Result<T | NodeSurvey, AnalysisError>> => {
  try {
    const result = await run();
    if (result.ok || signal?.aborted === true) return result;
    return ok(unsurveyed(id, result.error));
  } catch (error) {
    if (signal?.aborted === true) throw error;
    return ok(unsurveyed(id, error));
  }
};
