import { z } from "zod";
import { changedSinceSchema } from "./inventionChangedSince.js";
import * as F from "./inventionRequestFields.js";
import { inventionMutationIgnoreSchema } from "./inventionMutationScore.js";
import {
  surveyInventionTestsInputSchema,
  type SurveyInventionTestsInput,
} from "./inventionSurveyRequests.js";

/** The survey tool's fields: a knob that means here exactly what it means there is that tool's own field. */
const survey = surveyInventionTestsInputSchema.shape;

/** Input of the tool that surveys built leaves, strengthens the weak ones and surveys again until none is weak. */
export const hardenInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(256)
    .exactOptional()
    .describe("Leaves to harden; every built buildable leaf when omitted."),
  changed_since: changedSinceSchema,
  min_score: survey.min_score,
  max_mutants: z
    .int()
    .min(1)
    .max(20)
    .default(6)
    .describe("Most mutants to try per leaf, 1 to 20."),
  ignore: z
    .array(inventionMutationIgnoreSchema)
    .max(64)
    .exactOptional()
    .describe(
      "Surviving mutants you judged equivalent; they leave the score. IA never adds to this list itself.",
    ),
  isolate: survey.isolate,
  concurrency: z
    .int()
    .min(1)
    .max(3)
    .default(1)
    .describe(
      "Leaves surveyed at once, each in its own sandbox copy; above 1 requires isolate.",
    ),
  resume: z
    .boolean()
    .default(true)
    .describe(
      "True to take leaves the survey journal (.ia/survey.jsonl) already holds for their current build from the journal. A journaled leaf keeps its journaled mutants: pass false after raising max_mutants.",
    ),
  max_rounds: z
    .int()
    .min(1)
    .max(10)
    .default(4)
    .describe("Most survey rounds, 1 to 10."),
  max_usd: z
    .number()
    .positive()
    .max(10_000)
    .exactOptional()
    .describe(
      "Stop starting builder runs once the builder spend of this call reaches this many US dollars.",
    ),
});

/** Parsed input of the harden tool. */
export type HardenInventionInput = z.output<typeof hardenInventionInputSchema>;

/** The leaves one round surveys: the named ones, else the request's own selection. */
const selectionOf = (
  request: HardenInventionInput,
  named: readonly string[] | undefined,
): Pick<SurveyInventionTestsInput, "node_ids" | "changed_since"> => {
  if (named !== undefined) return { node_ids: [...named] };
  return {
    ...(request.node_ids !== undefined && { node_ids: request.node_ids }),
    ...(request.changed_since !== undefined && {
      changed_since: request.changed_since,
    }),
  };
};

/**
 * The survey request of one round. A follow-up round names its leaves in `round.node_ids` and
 * surveys exactly those, without `changed_since`; an empty list surveys nothing, never every leaf.
 * Any other round surveys the request's own selection. The survey knobs are the request's, and
 * they have the survey tool's bounds, so the result needs no parsing.
 */
export const surveyRequestOf = (
  request: HardenInventionInput,
  round: {
    readonly node_ids?: readonly string[] | undefined;
    readonly resume: boolean;
  },
): SurveyInventionTestsInput => ({
  workspace: request.workspace,
  ...selectionOf(request, round.node_ids),
  min_score: request.min_score,
  max_mutants: request.max_mutants,
  ...(request.ignore !== undefined && { ignore: request.ignore }),
  isolate: request.isolate,
  resume: round.resume,
  concurrency: request.concurrency,
});
