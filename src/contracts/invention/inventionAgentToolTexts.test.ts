import { describe, expect, it } from "vitest";

import {
  claimInventionNodeInputSchema,
  gatherInventionKnowledgeInputSchema,
  publishInventionInputSchema,
  searchInventionCatalogInputSchema,
} from "../../domain/invention/inventionAgentRequests.js";
import {
  CLAIM_INVENTION_NODE_TEXT,
  GATHER_INVENTION_KNOWLEDGE_TEXT,
  PUBLISH_INVENTION_TO_CATALOG_TEXT,
  SEARCH_INVENTION_CATALOG_TEXT,
} from "./inventionAgentToolTexts.js";

const cases = [
  [GATHER_INVENTION_KNOWLEDGE_TEXT, gatherInventionKnowledgeInputSchema],
  [CLAIM_INVENTION_NODE_TEXT, claimInventionNodeInputSchema],
  [PUBLISH_INVENTION_TO_CATALOG_TEXT, publishInventionInputSchema],
  [SEARCH_INVENTION_CATALOG_TEXT, searchInventionCatalogInputSchema],
] as const;

describe("agent tool texts", () => {
  describe.each(cases)("shared rules", (text, schema) => {
    it("has a description and valid titled examples", () => {
      expect(text.description.trim()).not.toBe("");
      expect(text.examples.length).toBeGreaterThan(0);
      for (const example of text.examples) {
        expect(example.title.trim()).not.toBe("");
        expect(schema.safeParse(example.input).success).toBe(true);
      }
    });
  });

  it("explains gather sources, apply and the empty-bundle refusal", () => {
    const { description } = GATHER_INVENTION_KNOWLEDGE_TEXT;
    for (const word of [
      "target",
      "evidence_bundle",
      ".ia/evidence/<node>.json",
      "gaps",
      "apply: true",
      "empty bundle",
      "`source`",
      "`header`",
      "`names`",
      "`evidence_ids`",
      "`operations`",
      "unverified versions",
      "config's `registries`",
      "doc comment",
      "ia invention-regmap --draft-from",
      "ia invention-trace",
    ])
      expect(description).toContain(word);
  });

  it("shows gather drafting from workspace source and nothing else", () => {
    const sourced = GATHER_INVENTION_KNOWLEDGE_TEXT.examples
      .map((example) =>
        gatherInventionKnowledgeInputSchema.parse(example.input),
      )
      .filter((input) => input.source !== undefined);
    expect(sourced).toHaveLength(1);
    expect(sourced[0]?.target).toBeUndefined();
    expect(sourced[0]?.evidence_bundle).toBeUndefined();
  });

  it("explains claims, leases and both refusals", () => {
    const { description } = CLAIM_INVENTION_NODE_TEXT;
    for (const word of [
      "claimed_elsewhere",
      "nothing_to_claim",
      "release: true",
      "submit_invention_build",
      "agent",
    ])
      expect(description).toContain(word);
  });

  it("explains the catalog pair and the prior_art citation", () => {
    expect(PUBLISH_INVENTION_TO_CATALOG_TEXT.description).toContain("catalog");
    expect(SEARCH_INVENTION_CATALOG_TEXT.description).toContain(
      "catalog:<entry_id>",
    );
  });

  it("shows gather applying a draft from a bundle, and only there", () => {
    const parsed = GATHER_INVENTION_KNOWLEDGE_TEXT.examples.map((example) => ({
      title: example.title,
      input: gatherInventionKnowledgeInputSchema.parse(example.input),
    }));
    const applying = parsed.filter((example) => example.input.apply);
    expect(applying).toHaveLength(1);
    expect(applying[0]?.title).toMatch(/^Record/);
    expect(applying[0]?.input.evidence_bundle).toBeDefined();
    for (const example of parsed.filter((candidate) => !candidate.input.apply))
      expect(example.title).toMatch(/^Draft/);
  });

  it("shows a claim being given back with release and a node id", () => {
    const parsed = CLAIM_INVENTION_NODE_TEXT.examples.map((example) => ({
      title: example.title,
      input: claimInventionNodeInputSchema.parse(example.input),
    }));
    const release = parsed.find((example) => /back/.test(example.title));
    expect(release?.input.release).toBe(true);
    expect(release?.input.node_id).toBeDefined();
    const claim = parsed.find((example) => example.title.startsWith("Claim"));
    expect(claim?.input.release).toBe(false);
  });

  it("shows a catalog search with a small explicit limit below the default", () => {
    const { input } = SEARCH_INVENTION_CATALOG_TEXT.examples[0] ?? {
      input: {},
    };
    const parsed = searchInventionCatalogInputSchema.parse(input);
    expect(parsed.limit).toBe(5);
    expect(SEARCH_INVENTION_CATALOG_TEXT.description).toContain("default 10");
    expect(
      searchInventionCatalogInputSchema.parse({
        catalog: input["catalog"],
        query: "q",
      }).limit,
    ).toBe(10);
  });

  it("documents gather depth with its real bounds and probe cap", () => {
    const { description, examples } = GATHER_INVENTION_KNOWLEDGE_TEXT;
    const real = gatherInventionKnowledgeInputSchema.parse({
      workspace: "/w",
      node_id: "1",
      source: "a.ts",
    });
    expect(description).toContain(`\`depth\` (0 to 3, default ${real.depth})`);
    expect(description).toContain("at most 8 probes");
    const deep = examples
      .map((example) =>
        gatherInventionKnowledgeInputSchema.parse(example.input),
      )
      .find((input) => input.depth === 2);
    expect(deep?.target).toBeDefined();
  });
});
