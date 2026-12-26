import { describe, expect, it } from "vitest";
import { plannerAnswerJsonSchema } from "./inventionPlannerSchema.js";

type Json = Record<string, any>;

describe("plannerAnswerJsonSchema", () => {
  const schema = plannerAnswerJsonSchema() as Json;

  it("is JSON that round-trips and requires knowledge and decision", () => {
    expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["knowledge", "decision"]);
    expect(Object.keys(schema.properties)).toEqual(["knowledge", "decision"]);
  });

  it("describes knowledge fields and every decision kind", () => {
    expect(Object.keys(schema.properties.knowledge.properties)).toEqual([
      "what_it_is",
      "what_it_does",
      "how_it_works",
      "sources",
    ]);
    const kinds = schema.properties.decision.anyOf.map(
      (option: Json) => option.properties.kind.const,
    );
    expect(kinds).toEqual(
      expect.arrayContaining(["split", "buildable", "atomic_fact", "blocked"]),
    );
  });

  it("drops regex patterns, nested $schema and oneOf", () => {
    const text = JSON.stringify(schema);
    expect(text).not.toContain('"pattern"');
    expect(text).not.toContain("$schema");
    expect(text).not.toContain("oneOf");
  });
});
