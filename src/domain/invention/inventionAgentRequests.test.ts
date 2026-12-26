import { describe, expect, it } from "vitest";
import {
  claimInventionNodeInputSchema,
  gatherInventionKnowledgeInputSchema,
  publishInventionInputSchema,
  searchInventionCatalogInputSchema,
} from "./inventionAgentRequests.js";

const ws = "/tmp/ws";

describe("gatherInventionKnowledgeInputSchema", () => {
  it("accepts exactly one of target and evidence_bundle", () => {
    const a = gatherInventionKnowledgeInputSchema.parse({
      workspace: ws,
      node_id: "1.1",
      target: "/tmp/bin",
    });
    expect(a.apply).toBe(false);
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        workspace: ws,
        node_id: "1",
        evidence_bundle: "/tmp/b.json",
        apply: true,
        expected_revision: 3,
      }).success,
    ).toBe(true);
  });

  it("takes prior_art alone or with a source, defaulting to false", () => {
    const base = { workspace: ws, node_id: "1" };
    const parse = (extra: object) =>
      gatherInventionKnowledgeInputSchema.safeParse({ ...base, ...extra });
    expect(parse({ prior_art: true }).success).toBe(true);
    expect(parse({ source: "src/a.ts", prior_art: true }).success).toBe(true);
    expect(parse({ prior_art: false }).success).toBe(false);
    expect(
      gatherInventionKnowledgeInputSchema.parse({ ...base, source: "src" })
        .prior_art,
    ).toBe(false);
  });

  it("validates header names, selected records and target operations", () => {
    const parse = (extra: object) =>
      gatherInventionKnowledgeInputSchema.safeParse({
        workspace: ws,
        node_id: "1",
        ...extra,
      });
    const header = "/tmp/demo.h";
    const evidence_ids = [`ev_${"a".repeat(64)}`];
    const target = "/tmp/board.dtb";
    expect(parse({ header, names: ["DEMO_*"] }).success).toBe(true);
    expect(
      parse({ evidence_bundle: "/tmp/b.json", evidence_ids }).success,
    ).toBe(true);
    expect(parse({ target, operations: ["inspect_devicetree"] }).success).toBe(
      true,
    );
    expect(parse({ target, operations: ["inspect_artifact"] }).success).toBe(
      false,
    );
    expect(parse({ target, header }).success).toBe(false);
    expect(parse({ target, evidence_ids }).error?.issues[0]?.path).toEqual([
      "evidence_ids",
    ]);
    expect(
      parse({ source: "src", names: ["DEMO"] }).error?.issues[0]?.path,
    ).toEqual(["names"]);
  });

  it("refuses neither and both", () => {
    const base = { workspace: ws, node_id: "1" };
    expect(gatherInventionKnowledgeInputSchema.safeParse(base).success).toBe(
      false,
    );
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        ...base,
        target: "/tmp/a",
        evidence_bundle: "/tmp/b",
      }).success,
    ).toBe(false);
  });

  it("refuses relative paths and unknown keys", () => {
    const base = { workspace: ws, node_id: "1" };
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        ...base,
        target: "rel/a",
      }).success,
    ).toBe(false);
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        ...base,
        target: "/tmp/a",
        extra: 1,
      }).success,
    ).toBe(false);
  });
});

describe("claimInventionNodeInputSchema", () => {
  it("defaults release and ttl", () => {
    const parsed = claimInventionNodeInputSchema.parse({
      workspace: ws,
      agent: "builder-1",
    });
    expect(parsed.release).toBe(false);
    expect(parsed.ttl_ms).toBe(1_800_000);
  });

  it("requires node_id to release", () => {
    expect(
      claimInventionNodeInputSchema.safeParse({
        workspace: ws,
        agent: "a",
        release: true,
      }).success,
    ).toBe(false);
    expect(
      claimInventionNodeInputSchema.safeParse({
        workspace: ws,
        agent: "a",
        release: true,
        node_id: "1.1",
      }).success,
    ).toBe(true);
  });

  it("bounds agent and ttl", () => {
    const base = { workspace: ws, agent: "a" };
    for (const bad of [
      { ...base, agent: "" },
      { ...base, agent: "x".repeat(65) },
      { ...base, ttl_ms: 59_999 },
      { ...base, ttl_ms: 86_400_001 },
    ])
      expect(claimInventionNodeInputSchema.safeParse(bad).success).toBe(false);
    expect(
      claimInventionNodeInputSchema.safeParse({ ...base, ttl_ms: 60_000 })
        .success,
    ).toBe(true);
  });
});

describe("publishInventionInputSchema", () => {
  it("needs a workspace and a catalog path", () => {
    expect(
      publishInventionInputSchema.safeParse({
        workspace: ws,
        catalog: "/tmp/cat.jsonl",
      }).success,
    ).toBe(true);
    expect(
      publishInventionInputSchema.safeParse({ workspace: ws }).success,
    ).toBe(false);
  });
});

describe("searchInventionCatalogInputSchema", () => {
  it("defaults limit and bounds query and limit", () => {
    const ok = searchInventionCatalogInputSchema.parse({
      catalog: "/tmp/c",
      query: "queue",
    });
    expect(ok.limit).toBe(10);
    for (const bad of [
      { catalog: "/tmp/c", query: "" },
      { catalog: "/tmp/c", query: "x".repeat(501) },
      { catalog: "/tmp/c", query: "q", limit: 0 },
      { catalog: "/tmp/c", query: "q", limit: 51 },
    ])
      expect(searchInventionCatalogInputSchema.safeParse(bad).success).toBe(
        false,
      );
  });
});
