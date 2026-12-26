import { describe, expect, it } from "vitest";
import type { InventionCatalogEntry } from "./inventionCatalog.js";
import {
  inventionBuildSchema,
  inventionDecisionSchema,
} from "./inventionLedger.js";
import { reuseMatches } from "./inventionReuse.js";

const hash = (c: string) => c.repeat(64);
const entry = (
  files: { path: string; sha256: string; loc: number }[],
): InventionCatalogEntry => ({
  entry_id: hash("e"),
  invention: "inv",
  node_id: "1.2",
  title: "t",
  goal: "g",
  interface: "i",
  files,
  test_command: ["x"],
  workspace: "/w",
  published_at: "2026-01-01T00:00:00Z",
});

describe("reuseMatches", () => {
  const catalogEntry = entry([
    { path: "a.ts", sha256: hash("a"), loc: 3 },
    { path: "b.ts", sha256: hash("b"), loc: 4 },
  ]);

  it("accepts when every entry digest appears among the node's files", () => {
    const result = reuseMatches(catalogEntry, [
      { path: "x/a.ts", sha256: hash("a") },
      { path: "x/b.ts", sha256: hash("b") },
      { path: "x/extra.ts", sha256: hash("c") },
    ]);
    expect(result).toEqual({ ok: true, value: null });
  });

  it("refuses with catalog_drift naming the missing file", () => {
    const result = reuseMatches(catalogEntry, [
      { path: "x/a.ts", sha256: hash("a") },
      { path: "x/b.ts", sha256: hash("d") },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.rule).toBe("catalog_drift");
    expect(result.error.message).toContain("b.ts");
    expect(result.error.node_id).toBe("1.2");
  });

  it("names the node it is checked for when given", () => {
    const result = reuseMatches(catalogEntry, [], "1.5");
    expect(result.ok || result.error.node_id).toBe("1.5");
  });

  it("accepts an entry without files", () => {
    expect(reuseMatches(entry([]), []).ok).toBe(true);
  });
});

describe("ledger reuse fields", () => {
  const decision = {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  };
  it("accepts buildable decisions with and without reuses", () => {
    expect(inventionDecisionSchema.safeParse(decision).success).toBe(true);
    const reuses = { catalog: "/c.json", entry_id: hash("e") };
    expect(
      inventionDecisionSchema.safeParse({ ...decision, reuses }).success,
    ).toBe(true);
    expect(
      inventionDecisionSchema.safeParse({
        ...decision,
        reuses: { catalog: "c", entry_id: "nope" },
      }).success,
    ).toBe(false);
    expect(
      inventionDecisionSchema.safeParse({ ...decision, reuses: undefined })
        .success,
    ).toBe(false);
  });

  it("accepts a build's reused_from only as an entry id", () => {
    const build = {
      build_id: 1,
      passed: true,
      attempts: 1,
      files: [],
      test_files: [],
      loc: 0,
      test_command: ["x"],
      exit_code: 0,
      duration_ms: 1,
      upstream_build_ids: [],
    };
    expect(inventionBuildSchema.safeParse(build).success).toBe(true);
    expect(
      inventionBuildSchema.safeParse({ ...build, reused_from: hash("e") })
        .success,
    ).toBe(true);
    expect(
      inventionBuildSchema.safeParse({ ...build, reused_from: "x" }).success,
    ).toBe(false);
  });
});
