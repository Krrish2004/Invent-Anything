import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  child,
  dependsOn,
  expectedRevision,
  nodeId,
  relativePaths,
  sources,
  workspace,
} from "./inventionRequestFields.js";

describe("invention request fields", () => {
  it("accepts an absolute workspace and refuses a relative one", () => {
    expect(workspace.safeParse("/tmp/ws").success).toBe(true);
    expect(workspace.safeParse("rel").success).toBe(false);
    expect(workspace.description).toContain(".ia/invention.json");
  });

  it("checks node ids", () => {
    expect(nodeId.safeParse("1.2.1").success).toBe(true);
    expect(nodeId.safeParse("3").success).toBe(false);
    expect(nodeId.description).toContain("Dotted node id");
  });

  it("bounds sources and keeps evidence_id", () => {
    const evidence_id = `ev_${"a".repeat(64)}`;
    const one = { basis: "observed", reference: "r", evidence_id };
    expect(sources.parse([one])).toEqual([one]);
    expect(sources.safeParse([]).success).toBe(false);
    expect(sources.safeParse(Array(33).fill(one)).success).toBe(false);
    expect(sources.safeParse([{ ...one, evidence_id: "x" }]).success).toBe(
      false,
    );
  });

  it("defaults relative paths to empty and bounds them", () => {
    const paths = relativePaths("the files");
    expect(paths.parse(undefined)).toEqual([]);
    expect(paths.description).toBe(
      "Up to 64 paths relative to the workspace listing the files.",
    );
    expect(paths.safeParse([""]).success).toBe(false);
    expect(paths.safeParse(Array(65).fill("a.ts")).success).toBe(false);
    expect(paths.safeParse(["a".repeat(1025)]).success).toBe(false);
  });

  it("takes a larger path limit", () => {
    const paths = relativePaths("the tests", 2048);
    expect(paths.description).toBe(
      "Up to 2048 paths relative to the workspace listing the tests.",
    );
    expect(paths.safeParse(Array(2048).fill("a.ts")).success).toBe(true);
    expect(paths.safeParse(Array(2049).fill("a.ts")).success).toBe(false);
  });

  it("parses a child strictly", () => {
    expect(child.parse({ title: "t", goal: "g" })).toEqual({
      title: "t",
      goal: "g",
    });
    expect(child.safeParse({ title: " ", goal: "g" }).success).toBe(false);
    expect(child.safeParse({ title: "t", goal: "g", x: 1 }).success).toBe(
      false,
    );
  });

  it("defaults depends_on to empty and caps it", () => {
    expect(dependsOn.parse(undefined)).toEqual([]);
    expect(dependsOn.parse(["1.1"])).toEqual(["1.1"]);
    expect(dependsOn.safeParse(Array(64).fill("1.1")).success).toBe(true);
    expect(dependsOn.safeParse(Array(65).fill("1.1")).success).toBe(false);
    expect(dependsOn.safeParse(["9"]).success).toBe(false);
  });

  it("makes expected_revision an optional positive integer", () => {
    const schema = z.strictObject({ expected_revision: expectedRevision });
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ expected_revision: 3 })).toEqual({
      expected_revision: 3,
    });
    for (const bad of [0, 1.5, "2"]) {
      expect(schema.safeParse({ expected_revision: bad }).success).toBe(false);
    }
    expect(expectedRevision.description).toContain(
      "ledger is at this revision",
    );
  });

  it("converts to JSON Schema", () => {
    for (const schema of [workspace, nodeId, sources, dependsOn, child]) {
      expect(() => z.toJSONSchema(schema)).not.toThrow();
    }
    expect(() => z.toJSONSchema(relativePaths("x"))).not.toThrow();
    expect(() =>
      z.toJSONSchema(z.strictObject({ r: expectedRevision })),
    ).not.toThrow();
  });
});
