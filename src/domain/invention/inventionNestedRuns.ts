import { z } from "zod";
import { inventionSpendSchema } from "./inventionSpend.js";

/**
 * One row per run of a nested invention, as invent on the parent reports it. `path` is the nested
 * invention's folder inside the parent workspace and `phase` is its phase after the run. `pinned`
 * is true when the parent recorded the pin in this round. `moved` is true when the run raised the
 * child's count of nodes or of complete nodes. `reason` says why the run failed or was refused,
 * and `limitations` are the child's own.
 */
export const nestedRunSchema = z.strictObject({
  node_id: z.string(),
  path: z.string(),
  phase: z.string().exactOptional(),
  pinned: z.boolean(),
  moved: z.boolean(),
  reason: z.string().exactOptional(),
  limitations: z.array(z.string()).exactOptional(),
  spend: inventionSpendSchema.exactOptional(),
});

/** The runs of nested inventions in one invent call, in the order they ran. */
export const nestedSchema = z.array(nestedRunSchema);

/** One run of a nested invention. */
export type NestedRun = z.infer<typeof nestedRunSchema>;

/**
 * The spend split by kind of run. `nested` is the spend of every run of a nested invention; it is
 * present only when the call has nested rows, so without it planner plus builder is the whole spend.
 */
export const spendByKindSchema = z.strictObject({
  planner: inventionSpendSchema,
  builder: inventionSpendSchema,
  reviewer: inventionSpendSchema.exactOptional(),
  nested: inventionSpendSchema.exactOptional(),
});
