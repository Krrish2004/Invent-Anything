import type { InventionCostHistory } from "./inventionCostHistory.js";

/** The depth the planner's small model starts at when `small_depth` is not configured. */
export const DEFAULT_SMALL_DEPTH = 3;

const MIN_RUNS = 5;
const SHALLOWER_AT = 0.9;
const DEEPER_BELOW = 0.6;
const MIN_DEPTH = 2;
const MAX_DEPTH = 16;

/** The depth planned by the small model, and why. */
export interface SmallDepth {
  readonly depth: number;
  readonly reason: string;
}

/**
 * The depth at which the planner's small model starts: the configured depth, one shallower (never
 * the root) once it decided at least 90% of at least 5 recorded runs, one deeper below 60%.
 */
export const smallDepthFor = (
  configured: number | undefined,
  history: InventionCostHistory | undefined,
  model: string,
): SmallDepth => {
  const base = configured ?? DEFAULT_SMALL_DEPTH;
  const seen = history?.planner_by_model?.[model];
  if (seen === undefined || seen.runs < MIN_RUNS)
    return {
      depth: base,
      reason: `${base} as configured; ${seen?.runs ?? 0} recorded run(s) of ${model}, ${MIN_RUNS} needed to adjust.`,
    };
  const rate = (seen.decided ?? 0) / seen.runs;
  const percent = `${Math.round(rate * 100)}% of ${seen.runs} runs of ${model} decided`;
  if (rate >= SHALLOWER_AT) {
    if (base <= MIN_DEPTH)
      return {
        depth: base,
        reason: `${base}: ${percent}, but ${MIN_DEPTH} is the shallowest depth (the root is never planned small).`,
      };
    return {
      depth: base - 1,
      reason: `${base - 1}: ${percent}, so it plans one level shallower than ${base}.`,
    };
  }
  if (rate < DEEPER_BELOW) {
    if (base >= MAX_DEPTH)
      return {
        depth: base,
        reason: `${base}: only ${percent}, but ${MAX_DEPTH} is the deepest depth.`,
      };
    return {
      depth: base + 1,
      reason: `${base + 1}: ${percent}, so it plans one level deeper than ${base}.`,
    };
  }
  return { depth: base, reason: `${base} as configured; ${percent}.` };
};
