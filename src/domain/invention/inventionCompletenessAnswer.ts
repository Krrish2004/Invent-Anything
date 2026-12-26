import { z } from "zod";
import type { Result } from "../result.js";
import { answerJsonSchema, parseAnswerJson } from "./inventionAnswerJson.js";

const requirementSchema = z.strictObject({
  id: z.int().min(1).describe("The number of the requirement sentence."),
  covered: z
    .boolean()
    .describe("True only when a named test exercises the requirement."),
  nodes: z
    .array(z.string().max(64))
    .max(16)
    .describe("Ids of the nodes that implement it."),
  tests: z
    .array(z.string().max(1024))
    .max(16)
    .describe("Test files or test commands that exercise it."),
  note: z
    .string()
    .max(400)
    .exactOptional()
    .describe("What is missing, when it is not covered."),
});

/** The completeness critic's answer: which nodes and tests cover each requirement of the goal. */
export const completenessAnswerSchema = z.strictObject({
  requirements: z
    .array(requirementSchema)
    .max(64)
    .describe("One entry for each numbered requirement sentence."),
});

/** Parsed answer of the completeness critic. */
export type CompletenessAnswer = z.output<typeof completenessAnswerSchema>;

/** The JSON Schema the critic's answer must follow, for claude's `--json-schema` option. */
export const completenessAnswerJsonSchema = (): Record<string, unknown> =>
  answerJsonSchema(completenessAnswerSchema);

/** Parse the critic's output into a validated coverage map; the error is one short line. */
export const parseCompletenessAnswer = (
  text: string,
): Result<CompletenessAnswer, string> =>
  parseAnswerJson(completenessAnswerSchema, text);
