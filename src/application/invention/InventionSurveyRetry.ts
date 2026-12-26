import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisCancelledError } from "../../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { NodeSurvey } from "./InventionSurveyResume.js";
import { withRoots } from "./InventionSurveyWorkers.js";

const UNSURVEYED = /could not be surveyed|tests fail without any mutant/u;
const BASELINE = /tests fail without any mutant/u;

/** True for a node that got no score because its baseline failed or its run was refused: under load, worth one more try alone. */
export const needsRetry = (survey: NodeSurvey): boolean =>
  survey.row.score === null &&
  survey.row.mutants === 0 &&
  survey.limitations.some((line) => UNSURVEYED.test(line));

const withNote = <T extends NodeSurvey>(survey: T, note: string): T => ({
  ...survey,
  limitations: survey.limitations.map((line) =>
    UNSURVEYED.test(line) ? `${line}; ${note}` : line,
  ),
});

const withLine = <T extends NodeSurvey>(survey: T, line: string): T => ({
  ...survey,
  limitations: [...survey.limitations, line],
});

/** The limitation of a node whose retry on its own passed; it names what failed under load: the baseline, or the survey itself. */
const passedLine = (
  id: string,
  first: NodeSurvey,
  concurrency: number,
): string => {
  const what = first.limitations.some((line) => BASELINE.test(line))
    ? `Node ${id}'s baseline failed`
    : `Node ${id} could not be surveyed`;
  return `${what} while surveying with concurrency ${concurrency} and passed on a retry on its own.`;
};

/** Where a retry copies the workspace from, how it surveys one node, and how a node that got no retry is finished. */
interface RetryScope<R> {
  readonly workspace: string;
  readonly operation: string;
  readonly isolate: boolean;
  /** How many nodes ran side by side when the first attempts failed. */
  readonly concurrency: number;
  readonly signal?: AbortSignal;
  /** Survey one node in the root; it journals and counts the node itself. */
  readonly attempt: (
    root: string,
    id: string,
  ) => Promise<Result<R, AnalysisError>>;
  /** Journal and count a node whose first result stands because its retry could not start. */
  readonly settle: (id: string, value: R) => Promise<R>;
}

/**
 * Retry each node that needs it on its own, one at a time after the parallel workers finished,
 * in a fresh root (a new sandbox with `isolate`). A retry that passes replaces the row and adds a
 * limitation saying what failed under load on the first attempt; one that fails again keeps its limitation
 * with a note saying so; one that could not start keeps the first result, noted with the reason,
 * and hands it to `settle`. Nothing is retried after an error in the pool or once the signal is
 * aborted: the cancellation sits at the node's index for the caller to return. Results stay at
 * their node's index.
 */
export const retryAlone = async <R extends NodeSurvey>(
  probe: InventionBuildProbe,
  scope: RetryScope<R>,
  done: readonly (Result<R, AnalysisError> | undefined)[],
  ids: readonly string[],
): Promise<(Result<R, AnalysisError> | undefined)[]> => {
  const out = [...done];
  // The caller returns an error of the pool as it is; a retry would only copy the workspace again.
  if (done.some((result) => result !== undefined && !result.ok)) return out;
  const aborted = () => scope.signal?.aborted === true;
  for (const [index, first] of done.entries()) {
    if (first === undefined || !first.ok || !needsRetry(first.value)) continue;
    const id = ids[index] as string;
    if (aborted()) {
      // Cancelled before this retry: report it without copying the workspace once more.
      out[index] = err(
        new AnalysisCancelledError(scope.operation, {
          cause: scope.signal?.reason,
        }),
      );
      break;
    }
    const retried = await withRoots(
      probe,
      {
        workspace: scope.workspace,
        operation: scope.operation,
        isolate: scope.isolate,
        count: 1,
      },
      async (roots) => scope.attempt(roots[0] as string, id),
    );
    if (!retried.ok) {
      // A retry that fails after a cancellation is the cancellation, not a node to report.
      if (aborted()) {
        out[index] = retried;
        break;
      }
      const reason = retried.error.userMessage ?? retried.error.message;
      const kept = withNote(
        first.value,
        `a retry on its own could not start: ${reason}`,
      );
      out[index] = ok(await scope.settle(id, kept));
      continue;
    }
    out[index] = ok(
      needsRetry(retried.value)
        ? withNote(retried.value, "a retry on its own also failed")
        : withLine(
            retried.value,
            passedLine(id, first.value, scope.concurrency),
          ),
    );
  }
  return out;
};
