import { z } from "zod";
import { changedSinceSchema } from "./inventionChangedSince.js";
import * as F from "./inventionRequestFields.js";
import { inventionMutationIgnoreSchema } from "./inventionMutationScore.js";

/** Input of the tool that runs the mutation check across built leaves. */
export const surveyInventionTestsInputSchema = z.strictObject({
  workspace: F.workspace,
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(256)
    .exactOptional()
    .describe("Nodes to survey; every built buildable leaf when omitted."),
  changed_since: changedSinceSchema,
  min_score: z
    .number()
    .min(0)
    .max(1)
    .default(0.6)
    .describe("Smallest killed/mutants ratio that is not weak, 0 to 1."),
  max_mutants: z
    .int()
    .min(1)
    .max(20)
    .default(6)
    .describe("Most mutants to try per node, 1 to 20."),
  ignore: z
    .array(inventionMutationIgnoreSchema)
    .max(64)
    .exactOptional()
    .describe("Surviving mutants judged harmless; they leave the score."),
  isolate: z
    .boolean()
    .default(false)
    .describe(
      "True to mutate a temporary copy of the workspace, not the files in place.",
    ),
  resume: z
    .boolean()
    .default(false)
    .describe(
      "True to skip nodes the survey journal (.ia/survey.jsonl) already holds for their current build.",
    ),
  concurrency: z
    .int()
    .min(1)
    .max(3)
    .default(1)
    .describe(
      "Nodes surveyed at once, 1 to 3, each in its own sandbox copy; above 1 requires isolate.",
    ),
});

/** Parsed input of the survey tool. */
export type SurveyInventionTestsInput = z.output<
  typeof surveyInventionTestsInputSchema
>;
