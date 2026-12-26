/** Runs needed before the record moves the small-model size limit. */
const MIN_RUNS = 5;
const GOOD_RATE = 0.8;
const POOR_RATE = 0.5;
/** The largest leaf, in lines, a good record can send to the small model. */
export const MAX_SMALL_LOC = 120;

/** What the history holds for the small model; `faulted` runs failed on the planner's decision. */
export interface SmallModelRecord {
  readonly runs: number;
  readonly passed?: number | undefined;
  readonly faulted?: number | undefined;
}

export interface SmallLocLimit {
  readonly limit: number;
  readonly reason: string;
}

/**
 * The largest leaf, in lines, that starts on the small model: the configured `small_loc`,
 * doubled (at most 120) when the model passed at least 80% of at least 5 recorded runs, halved
 * (at least 1) when it passed under 50%.
 */
export const smallLocLimit = (
  smallLoc: number,
  model: string,
  record: SmallModelRecord | undefined,
): SmallLocLimit => {
  const tooFew = {
    limit: smallLoc,
    reason: `${model} has too few recorded runs to move the limit, so leaves up to ${smallLoc} lines start on it.`,
  };
  if (record?.passed === undefined) return tooFew;
  // A run that failed on the planner's decision says nothing about the builder model.
  const faulted = record.faulted ?? 0;
  const judged = record.runs - faulted;
  if (judged < MIN_RUNS) return tooFew;
  const rate = record.passed / judged;
  const seen =
    faulted === 0
      ? `${model} passed ${record.passed} of ${judged} recorded runs`
      : `${model} passed ${record.passed} of ${judged} judged runs (${faulted} more failed on planner decisions and do not count)`;
  if (rate >= GOOD_RATE) {
    const limit = Math.min(2 * smallLoc, MAX_SMALL_LOC);
    return {
      limit,
      reason: `${seen}, so leaves up to ${limit} lines start on it.`,
    };
  }
  if (rate < POOR_RATE) {
    const limit = Math.max(1, Math.floor(smallLoc / 2));
    return {
      limit,
      reason: `${seen}, so only leaves up to ${limit} lines start on it.`,
    };
  }
  return {
    limit: smallLoc,
    reason: `${seen}, so leaves up to ${smallLoc} lines start on it.`,
  };
};
