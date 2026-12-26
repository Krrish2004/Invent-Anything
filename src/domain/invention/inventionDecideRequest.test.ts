import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  decideInventionNodeInputSchema,
  decisionInputOf,
} from "./inventionDecideRequest.js";

const workspace = "/tmp/ws";
const sources = [{ basis: "observed", reference: "strings output" }];
const child = { title: "Part", goal: "Do a part" };
const buildable = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 50,
};
const regroup = {
  kind: "regroup",
  title: "Merged",
  goal: "Merge parts",
  glue: "g",
  what_it_is: "a",
  what_it_does: "b",
  sources,
  second: child,
};
const decideWith = (decision: unknown, extra: object = {}) =>
  decideInventionNodeInputSchema.safeParse({
    workspace,
    node_id: "1",
    decision,
    ...extra,
  });
const decide = (decision: unknown) => {
  const parsed = decideWith(decision);
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data.decision;
};

describe("decide request schema", () => {
  it("parses every decision kind and applies defaults", () => {
    expect(
      decide({ kind: "split", glue: "g", children: [child, child] }),
    ).toMatchObject({ kind: "split" });
    expect(
      decide({ kind: "atomic_fact", statement: "s", sources }),
    ).toMatchObject({ kind: "atomic_fact" });
    expect(decide(buildable)).toMatchObject({ depends_on: [] });
    expect(decide({ kind: "blocked", constraint: "c" })).toMatchObject({
      unblock_condition: null,
      invariant: false,
    });
    expect(decide({ kind: "reopen" })).toEqual({ kind: "reopen" });
  });

  it("refuses bad decisions", () => {
    const parse = (decision: unknown) => decideWith(decision).success;
    expect(
      parse({ kind: "split", glue: "g", children: [child, child, child] }),
    ).toBe(false);
    expect(parse({ kind: "split", glue: "g", children: [child] })).toBe(false);
    expect(parse({ kind: "explode" })).toBe(false);
    expect(parse({ kind: "reopen", extra: 1 })).toBe(false);
    expect(parse({ ...buildable, estimated_loc: 121 })).toBe(false);
  });

  it("accepts depends_on on a split and defaults it to empty", () => {
    const split = (extra: object) =>
      decide({ kind: "split", glue: "g", children: [child, child], ...extra });
    expect(split({ depends_on: ["1.1"] })).toMatchObject({
      depends_on: ["1.1"],
    });
    expect(split({})).toMatchObject({ depends_on: [] });
  });

  it("takes optional prior_art on buildable", () => {
    expect(decide(buildable)).not.toHaveProperty("prior_art");
    expect(decide({ ...buildable, prior_art: "lib x" })).toMatchObject({
      prior_art: "lib x",
    });
    expect(decideWith({ ...buildable, prior_art: " " }).success).toBe(false);
    expect(
      decideWith({ ...buildable, prior_art: "x".repeat(2001) }).success,
    ).toBe(false);
  });

  it("takes invariant and best_achievable on blocked", () => {
    expect(
      decide({
        kind: "blocked",
        constraint: "c",
        invariant: true,
        best_achievable: "half",
      }),
    ).toMatchObject({ invariant: true, best_achievable: "half" });
    expect(decide({ kind: "blocked", constraint: "c" })).not.toHaveProperty(
      "best_achievable",
    );
    expect(
      decideWith({ kind: "blocked", constraint: "c", invariant: "yes" })
        .success,
    ).toBe(false);
  });

  it("parses a regroup decision", () => {
    expect(decide(regroup)).toMatchObject({ kind: "regroup", second: child });
    expect(decide({ ...regroup, how_it_works: "h" })).toMatchObject({
      how_it_works: "h",
    });
    expect(decide(regroup)).not.toHaveProperty("how_it_works");
  });

  it("refuses bad regroup decisions", () => {
    const { second: _second, ...noSecond } = regroup;
    const { sources: _sources, ...noSources } = regroup;
    for (const bad of [
      noSecond,
      noSources,
      { ...regroup, sources: [] },
      { ...regroup, extra: 1 },
      { ...regroup, what_it_is: " " },
      { ...regroup, second: { title: "t" } },
    ]) {
      expect(decideWith(bad).success).toBe(false);
    }
  });

  it("takes an optional expected_revision", () => {
    const reopen = { kind: "reopen" };
    expect(decideWith(reopen).success).toBe(true);
    const parsed = decideWith(reopen, { expected_revision: 4 });
    expect(parsed.success && parsed.data.expected_revision).toBe(4);
    expect(decideWith(reopen, { expected_revision: 0 }).success).toBe(false);
  });

  it("refuses a relative workspace", () => {
    expect(
      decideInventionNodeInputSchema.safeParse({
        workspace: "rel",
        node_id: "1",
        decision: { kind: "reopen" },
      }).success,
    ).toBe(false);
  });

  it("accepts the integration decision and refuses a bad value", () => {
    expect(decide({ kind: "integration", integration: "none" })).toEqual({
      kind: "integration",
      integration: "none",
    });
    expect(decideWith({ kind: "integration" }).success).toBe(false);
    expect(
      decideWith({ kind: "integration", integration: "all" }).success,
    ).toBe(false);
  });

  it("accepts swap and planned files, and refuses bad ones", () => {
    expect(decide({ kind: "swap", with: "1.2" })).toEqual({
      kind: "swap",
      with: "1.2",
    });
    expect(decide({ ...buildable, files: ["src/a.ts"] })).toMatchObject({
      files: ["src/a.ts"],
    });
    expect(decideWith({ kind: "swap" }).success).toBe(false);
    expect(decideWith({ kind: "swap", with: "x" }).success).toBe(false);
    expect(decideWith({ ...buildable, files: [] }).success).toBe(false);
  });

  it("converts to JSON Schema", () => {
    expect(() => z.toJSONSchema(decideInventionNodeInputSchema)).not.toThrow();
  });
});

describe("decisionInputOf", () => {
  const parse = (decision: unknown) =>
    decideInventionNodeInputSchema.parse({
      workspace: "/w",
      node_id: "1",
      decision,
    }).decision;
  it("passes non-regroup decisions through unchanged", () => {
    const decision = parse({ kind: "reopen" });
    expect(decisionInputOf(decision)).toBe(decision);
  });
  it("passes integration through unchanged", () => {
    const decision = parse({ kind: "integration", integration: "tests" });
    expect(decisionInputOf(decision)).toBe(decision);
  });
  it("passes swap through unchanged", () => {
    const decision = parse({ kind: "swap", with: "1.2" });
    expect(decisionInputOf(decision)).toBe(decision);
  });
  it("gathers regroup's flat fields into knowledge", () => {
    const decision = parse({
      kind: "regroup",
      title: "Core",
      goal: "g",
      glue: "joins",
      what_it_is: "a",
      what_it_does: "b",
      how_it_works: "c",
      sources: [{ basis: "observed", reference: "r" }],
      second: { title: "New", goal: "n" },
    });
    expect(decisionInputOf(decision)).toEqual({
      kind: "regroup",
      title: "Core",
      goal: "g",
      glue: "joins",
      second: { title: "New", goal: "n" },
      knowledge: {
        what_it_is: "a",
        what_it_does: "b",
        how_it_works: "c",
        sources: [{ basis: "observed", reference: "r" }],
      },
    });
  });
});

describe("regroup decision text limits", () => {
  it.each([
    ["title", 200],
    ["goal", 4000],
    ["glue", 4000],
    ["what_it_is", 4000],
    ["what_it_does", 4000],
    ["how_it_works", 4000],
  ] as const)("limits regroup %s to %i characters", (field, limit) => {
    const parse = (length: number) =>
      decideWith({ ...regroup, [field]: "x".repeat(length) }).success;
    expect([parse(limit), parse(limit + 1)]).toEqual([true, false]);
  });
});

describe("test-only leaves", () => {
  const files = (list: string[], depends_on: string[] = []) =>
    decideWith({ ...buildable, files: list, depends_on });

  it("refuses a buildable whose planned files are all tests, naming the dependency", () => {
    const parsed = files(["test/checker-expr.test.mjs"], ["1.1.2.1.1"]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.message).toContain(
      "Every planned file of this leaf is a test (test/checker-expr.test.mjs)",
    );
    expect(parsed.error?.message).toContain("(node 1.1.2.1.1)");
  });

  it("cuts the file list to three and omits the node with several dependencies", () => {
    const parsed = files(
      ["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"],
      ["1.1", "1.2"],
    );
    expect(parsed.error?.message).toContain("a.test.ts, b.test.ts, c.test.ts)");
    expect(parsed.error?.message).not.toContain("d.test.ts");
    expect(parsed.error?.message).not.toContain("(node ");
  });

  it("accepts source with tests, a buildable without files and a split", () => {
    expect(files(["src/a.ts", "src/a.test.ts"]).success).toBe(true);
    expect(decideWith(buildable).success).toBe(true);
    expect(
      decideWith({ kind: "split", glue: "g", children: [child, child] })
        .success,
    ).toBe(true);
  });
});
