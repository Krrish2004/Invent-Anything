import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  proposeInventionTreeInputSchema,
  recordInventionKnowledgeInputSchema,
  startInventionInputSchema,
} from "./inventionStartRequests.js";

const workspace = "/tmp/ws";
const sources = [{ basis: "observed", reference: "strings output" }];
const knowledge = {
  workspace,
  node_id: "1.2",
  what_it_is: "a",
  what_it_does: "b",
  sources,
};

describe("start request schema", () => {
  it("parses a start request", () => {
    expect(
      startInventionInputSchema.parse({ workspace, name: "n", goal: "g" }),
    ).toEqual({ workspace, name: "n", goal: "g" });
  });

  it("refuses a relative workspace and blank text", () => {
    expect(
      startInventionInputSchema.safeParse({
        workspace: "rel",
        name: "n",
        goal: "g",
      }).success,
    ).toBe(false);
    expect(
      startInventionInputSchema.safeParse({ workspace, name: " ", goal: "g" })
        .success,
    ).toBe(false);
  });
});

describe("record knowledge request schema", () => {
  it("parses a knowledge request", () => {
    expect(recordInventionKnowledgeInputSchema.parse(knowledge)).toEqual(
      knowledge,
    );
  });

  it("takes how_it_works, evidence_bundle and expected_revision", () => {
    const full = {
      ...knowledge,
      how_it_works: "by x",
      evidence_bundle: "/tmp/bundle.json",
      expected_revision: 2,
    };
    expect(recordInventionKnowledgeInputSchema.parse(full)).toEqual(full);
    expect(
      recordInventionKnowledgeInputSchema.shape.how_it_works.description,
    ).toBe("How it works or will be built: the third question of the method.");
    expect(
      recordInventionKnowledgeInputSchema.shape.evidence_bundle.description,
    ).toBe(
      "Exported REA evidence bundle that contains every cited evidence_id",
    );
  });

  it("refuses bad new fields", () => {
    for (const bad of [
      { how_it_works: " " },
      { how_it_works: "x".repeat(4001) },
      { evidence_bundle: "relative.json" },
      { expected_revision: 0 },
    ]) {
      expect(
        recordInventionKnowledgeInputSchema.safeParse({ ...knowledge, ...bad })
          .success,
      ).toBe(false);
    }
  });
});

describe("propose tree request schema", () => {
  it("takes a strategy and refuses an unknown one", () => {
    const base = { workspace, source_dir: "/src" };
    expect(
      proposeInventionTreeInputSchema.parse({ ...base, strategy: "directory" })
        .strategy,
    ).toBe("directory");
    expect(
      proposeInventionTreeInputSchema.safeParse({ ...base, strategy: "x" })
        .success,
    ).toBe(false);
  });

  it("defaults apply to false", () => {
    expect(
      proposeInventionTreeInputSchema.parse({ workspace, source_dir: "/src" }),
    ).toEqual({
      workspace,
      source_dir: "/src",
      apply: false,
      strategy: "dependency",
    });
    expect(
      proposeInventionTreeInputSchema.parse({
        workspace,
        source_dir: "/src",
        apply: true,
      }).apply,
    ).toBe(true);
  });

  it("refuses relative paths, a missing source_dir and extras", () => {
    for (const bad of [
      { workspace, source_dir: "src" },
      { workspace: "rel", source_dir: "/src" },
      { workspace },
      { workspace, source_dir: "/src", apply: "yes" },
      { workspace, source_dir: "/src", extra: 1 },
    ]) {
      expect(proposeInventionTreeInputSchema.safeParse(bad).success).toBe(
        false,
      );
    }
  });
});

describe("start request JSON Schema", () => {
  it("converts", () => {
    for (const schema of [
      startInventionInputSchema,
      recordInventionKnowledgeInputSchema,
      proposeInventionTreeInputSchema,
    ]) {
      expect(() => z.toJSONSchema(schema)).not.toThrow();
    }
  });
});

describe("start request text limits", () => {
  const parseStart = (patch: object) =>
    startInventionInputSchema.safeParse({
      workspace,
      name: "n",
      goal: "g",
      ...patch,
    }).success;
  const parseKnowledge = (patch: object) =>
    recordInventionKnowledgeInputSchema.safeParse({ ...knowledge, ...patch })
      .success;

  it.each([
    ["name", 200],
    ["goal", 4000],
  ])("limits start %s to %i characters", (field, max) => {
    expect([
      parseStart({ [field]: "x".repeat(max) }),
      parseStart({ [field]: "x".repeat(max + 1) }),
    ]).toEqual([true, false]);
  });

  it.each([
    ["what_it_is", 4000],
    ["what_it_does", 4000],
  ])("limits knowledge %s to %i characters", (field, max) => {
    expect([
      parseKnowledge({ [field]: "x".repeat(max) }),
      parseKnowledge({ [field]: "x".repeat(max + 1) }),
    ]).toEqual([true, false]);
  });
});
