import { DEFAULT_MODEL } from "./InventionDispatchRun.js";
import type { Builder } from "./InventionDispatchTypes.js";

const DEFAULT_SMALL_LOC = 40;

/** The leaf size a small model builds, or undefined when the builder has no small model. */
export const smallLocOf = (
  builder: Pick<Builder, "small_model" | "small_loc"> | undefined,
): number | undefined =>
  builder?.small_model === undefined
    ? undefined
    : (builder.small_loc ?? DEFAULT_SMALL_LOC);

/**
 * The small model for a leaf's attempt, or undefined for the builder's normal model. Only the
 * first attempt of a leaf at most `small_loc` lines runs small. Routing applies to the preset
 * only: an explicit builder command carries no model, so it is never routed.
 */
export const smallModelFor = (
  builder: Builder,
  leaf: { readonly estimated_loc?: number | undefined },
  attempt: number,
): string | undefined =>
  attempt === 1 &&
  builder.command === undefined &&
  builder.small_model !== undefined &&
  leaf.estimated_loc !== undefined &&
  leaf.estimated_loc <= (builder.small_loc ?? DEFAULT_SMALL_LOC)
    ? builder.small_model
    : undefined;

/** The model an attempt runs with; undefined for an explicit command builder. */
export const modelUsed = (
  builder: Builder,
  small: string | undefined,
): string | undefined =>
  builder.preset === undefined
    ? undefined
    : (small ?? builder.model ?? DEFAULT_MODEL);
