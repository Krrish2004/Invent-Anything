import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  claimInventionNodeInputSchema,
  gatherInventionKnowledgeInputSchema,
  publishInventionInputSchema,
  searchInventionCatalogInputSchema,
  decideInventionNodeInputSchema,
  inspectInventionInputSchema,
  proposeInventionTreeInputSchema,
  recordInventionKnowledgeInputSchema,
  startInventionInputSchema,
  submitInventionBuildInputSchema,
  type SubmitInventionBuildInput,
} from "./inventionRequests.js";

describe("invention requests glue", () => {
  it("re-exports every request schema", () => {
    for (const schema of [
      startInventionInputSchema,
      recordInventionKnowledgeInputSchema,
      proposeInventionTreeInputSchema,
      decideInventionNodeInputSchema,
      submitInventionBuildInputSchema,
      inspectInventionInputSchema,
      claimInventionNodeInputSchema,
      gatherInventionKnowledgeInputSchema,
      publishInventionInputSchema,
      searchInventionCatalogInputSchema,
    ]) {
      expect(() => z.toJSONSchema(schema)).not.toThrow();
    }
  });

  it("exposes the submit input type", () => {
    const input: SubmitInventionBuildInput =
      submitInventionBuildInputSchema.parse({
        workspace: "/tmp/ws",
        node_id: "1",
        test_command: ["node"],
      });
    expect(input.timeout_ms).toBe(300_000);
  });

  it("advertises architecture-first mode as an optional boolean for start", () => {
    const request = { workspace: "/tmp/ws", name: "Thing", goal: "A goal" };
    const schema = z.toJSONSchema(startInventionInputSchema);
    expect(schema.properties?.architecture_first).toMatchObject({
      type: "boolean",
    });
    expect(schema.required).not.toContain("architecture_first");
    expect(startInventionInputSchema.parse(request)).toEqual(request);
    expect(
      startInventionInputSchema.safeParse({
        ...request,
        architecture_first: "true",
      }).success,
    ).toBe(false);
  });
});
