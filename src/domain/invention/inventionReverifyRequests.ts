import { z } from "zod";
import { changedSinceSchema } from "./inventionChangedSince.js";
import * as F from "./inventionRequestFields.js";

/** Input of the tool that rebuilds stale nodes from their recorded builds. */
export const reverifyInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(256)
    .exactOptional()
    .describe("Nodes to rebuild when stale; every stale node when omitted."),
  changed_since: changedSinceSchema,
  limit: z
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Most nodes to rebuild in this call, 1 to 500."),
  require_red: z
    .boolean()
    .default(false)
    .describe("True to require each rebuilt node's tests to fail without it."),
  timeout_ms: z
    .int()
    .min(1000)
    .max(3_600_000)
    .default(300_000)
    .describe("Time limit for each rebuild's test command, in milliseconds."),
  concurrency: z
    .int()
    .min(1)
    .max(8)
    .default(1)
    .describe(
      "Nodes that do not depend on each other rebuilt at once, 1 to 8.",
    ),
  include_unbuilt: z
    .boolean()
    .default(false)
    .describe(
      "True to also build never-built nodes whose tests IA can discover.",
    ),
  keep_going: z
    .boolean()
    .default(false)
    .describe(
      "True to keep rebuilding nodes that do not depend on a failed one; every failure is listed in limitations.",
    ),
});
