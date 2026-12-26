import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** The longest stretch of a run's output that goes into a reason or limitation. */
export const OUTPUT_LIMIT = 400;

/** The result of one `probe.runTest` call. */
export type RunResult = Awaited<
  ReturnType<InventionServiceContext["probe"]["runTest"]>
>;

export const messageOf = (error: AnalysisError): string =>
  (error as { userMessage?: string }).userMessage ?? error.message;

/** At most `limit` characters of `text`, cut with an ellipsis. */
export const cut = (text: string, limit = OUTPUT_LIMIT): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

/**
 * Why a planner or builder run could not start, or undefined when it did. It could not start
 * when it failed to spawn, or when a preset run exited non-zero and wrote no cost: the preset
 * wrapper writes a cost once claude answered, so none means claude never did. An explicit
 * command writes no cost file, so only a spawn failure counts for it.
 */
export const couldNotStart = (
  run: RunResult,
  attempt: { readonly preset: boolean; readonly costed: boolean },
): string | undefined => {
  if (!run.ok) return cut(messageOf(run.error));
  const { exit_code, timed_out, output_tail } = run.value;
  if (!attempt.preset || attempt.costed || timed_out || exit_code === 0)
    return undefined;
  const tail = output_tail.trim();
  return tail === "" ? `exited with ${exit_code}` : cut(tail);
};

/** The limitation for a node whose planner or builder could not start. */
export const notStartedLimitation = (
  who: "planner" | "builder",
  nodeId: string,
  reason: string | undefined,
): string => {
  // The entry's reason already opens with "The <who> could not start: "; say it once.
  const why = (reason ?? "no reason given").replace(
    /^The (?:planner|builder) could not start: /u,
    "",
  );
  return `Node ${nodeId}: the ${who} could not start (${cut(why)}), so IA stopped; fix it and rerun.`;
};
