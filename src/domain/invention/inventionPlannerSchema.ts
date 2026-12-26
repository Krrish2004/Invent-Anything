import { z } from "zod";
import { decideInventionNodeInputSchema } from "./inventionDecideRequest.js";
import { inventionKnowledgeSchema } from "./inventionLedger.js";

type Json = Record<string, unknown>;

/**
 * Make a converted schema friendlier to structured-output decoders: `oneOf` becomes `anyOf`, and
 * regex `pattern`s (id lookaheads) and the empty `{}` entries left by refinements are dropped. IA validates the answer with the real schemas.
 */
const isEmptyObject = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 0;

const relax = (value: unknown): unknown => {
  if (Array.isArray(value))
    return value.filter((entry) => !isEmptyObject(entry)).map(relax);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value as Json)
      .filter(([key]) => key !== "pattern" && key !== "$schema")
      .map(([key, entry]) => [key === "oneOf" ? "anyOf" : key, relax(entry)]),
  );
};

const convert = (schema: z.ZodType): unknown =>
  relax(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }));

/** The JSON Schema of the planner's answer: `{ knowledge, decision }`, from IA's own Zod schemas. */
export const plannerAnswerJsonSchema = (): Json => ({
  type: "object",
  properties: {
    knowledge: convert(inventionKnowledgeSchema),
    decision: convert(decideInventionNodeInputSchema.shape.decision),
  },
  required: ["knowledge", "decision"],
  additionalProperties: false,
});
