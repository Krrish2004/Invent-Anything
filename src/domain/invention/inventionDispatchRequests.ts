import { z } from "zod";
import * as F from "./inventionRequestFields.js";

/** Input of the tool that hands ready leaves to the configured builder command. */
export const dispatchInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  apply: z
    .boolean()
    .default(false)
    .describe(
      "True to run the builder command; false previews the leaves and the command.",
    ),
  limit: z
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Most leaves to dispatch in this call, 1 to 500."),
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(500)
    .exactOptional()
    .describe("Only these leaves; default every claimable leaf."),
  repair: z
    .boolean()
    .exactOptional()
    .describe("True to repair failed glue builds and try the glue again."),
});

/** Parsed input of the dispatch tool. */
export type DispatchInventionInput = z.output<
  typeof dispatchInventionInputSchema
>;
