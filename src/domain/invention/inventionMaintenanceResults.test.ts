import { describe, expect, it } from "vitest";
import {
  adoptedSchema,
  billOfMaterialsSchema,
  dispatchedSchema,
  impactSchema,
  placementsSchema,
  priorArtSchema,
  rebuiltSchema,
  surveySchema,
  unconfirmedSchema,
  workspaceConfigSchema,
  wouldRefuseSchema,
} from "./inventionMaintenanceResults.js";

describe("invention maintenance result schemas", () => {
  it("accepts a config with or without a runner and refuses unknown keys", () => {
    expect(workspaceConfigSchema.parse({})).toEqual({});
    const runner = {
      test_runner: {
        command: ["npm", "test"],
        focused_command: ["npm", "run", "focused"],
        focused_pattern: "^tests/",
      },
    };
    expect(workspaceConfigSchema.parse(runner)).toEqual(runner);
    expect(workspaceConfigSchema.safeParse({ runner: [] }).success).toBe(false);
    expect(
      workspaceConfigSchema.safeParse({ test_runner: { command: "npm" } })
        .success,
    ).toBe(false);
  });

  it("accepts placements only on the after or before side", () => {
    const placement = {
      path: "src/a.ts",
      anchor: "1.2",
      side: "after",
      leaf_id: "1.3",
      title: "a",
      goal: "g",
      depends_on: ["1.1"],
    };
    expect(placementsSchema.parse([placement])).toEqual([placement]);
    expect(
      placementsSchema.safeParse([{ ...placement, side: "inside" }]).success,
    ).toBe(false);
  });

  it("checks rebuilt, survey and adopted rows", () => {
    expect(rebuiltSchema.parse([{ node_id: "1", passed: true }])).toHaveLength(
      1,
    );
    const row = {
      node_id: "1",
      mutants: 4,
      killed: 3,
      score: 0.75,
      weak: false,
    };
    expect(surveySchema.parse([row, { ...row, score: null }])).toHaveLength(2);
    expect(
      surveySchema.safeParse([{ ...row, mutants: 0, killed: 0, score: null }])
        .success,
    ).toBe(true);
    expect(surveySchema.safeParse([{ ...row, score: 1.5 }]).success).toBe(
      false,
    );
    expect(surveySchema.safeParse([{ ...row, killed: -1 }]).success).toBe(
      false,
    );
    expect(
      adoptedSchema.parse([
        { leaf_id: "1", path: "a.ts", tests: ["a.test.ts"] },
      ]),
    ).toHaveLength(1);
    expect(adoptedSchema.safeParse([{ leaf_id: "1" }]).success).toBe(false);
  });

  it("requires all four impact lists", () => {
    const impact = {
      files: ["a.ts"],
      changed: ["1.1"],
      rebuild: ["1"],
      rebuild_if_interface_changes: [],
    };
    expect(impactSchema.parse(impact)).toEqual(impact);
    expect(
      impactSchema.safeParse({ ...impact, rebuild: undefined }).success,
    ).toBe(false);
  });

  it("checks would_refuse, dispatched, bill of materials and prior art rows", () => {
    expect(
      wouldRefuseSchema.parse([{ node_id: "1.2", reason: "no tests" }]),
    ).toHaveLength(1);
    const dispatched = { node_id: "1.1", attempts: 2, passed: false };
    expect(
      dispatchedSchema.parse([dispatched, { ...dispatched, reason: "red" }]),
    ).toHaveLength(2);
    expect(
      dispatchedSchema.safeParse([{ ...dispatched, attempts: -1 }]).success,
    ).toBe(false);
    const source = {
      kind: "package",
      ecosystem: "npm",
      name: "zod",
      version: "4.1.0",
    };
    const row = {
      node_id: "1.1.1",
      source,
      pinned: true,
      dependents: ["1.2.1"],
    };
    expect(
      billOfMaterialsSchema.parse([{ ...row, license: "MIT" }]),
    ).toHaveLength(1);
    expect(
      billOfMaterialsSchema.safeParse([{ ...row, source: { kind: "x" } }])
        .success,
    ).toBe(false);
    expect(
      priorArtSchema.parse([
        { source, provides: "schema validation", why: "declared dependency" },
      ]),
    ).toHaveLength(1);
  });
});

describe("maintenance result schema boundaries", () => {
  const accepts =
    (schema: { safeParse: (v: unknown) => { success: boolean } }) =>
    (value: unknown) =>
      schema.safeParse(value).success;

  it("bounds the builder small_loc to 1 through 120", () => {
    const ok = accepts(workspaceConfigSchema);
    const builder = (small_loc: number) => ({
      builder: {
        preset: "claude",
        small_loc,
        concurrency: 1,
        timeout_ms: 1,
        attempts: 1,
      },
    });
    expect(ok(builder(1))).toBe(true);
    expect(ok(builder(120))).toBe(true);
    expect(ok(builder(0))).toBe(false);
    expect(ok(builder(121))).toBe(false);
  });

  it.each(["builder", "planner"] as const)(
    "needs exactly one of command and preset in the %s",
    (key) => {
      const ok = accepts(workspaceConfigSchema);
      const body = { concurrency: 1, timeout_ms: 1, attempts: 1 };
      const wrap = (extra: object) => ({ [key]: { ...body, ...extra } });
      expect(ok(wrap({ command: ["x"] }))).toBe(true);
      expect(ok(wrap({ preset: "claude" }))).toBe(true);
      expect(ok(wrap({ command: ["x"], preset: "claude" }))).toBe(false);
      expect(ok(wrap({}))).toBe(false);
    },
  );

  it("bounds an unconfirmed mutant's line and reason", () => {
    const ok = accepts(unconfirmedSchema);
    const row = { file: "a.ts", line: 1, operator: "op", reason: "r" };
    expect(ok(row)).toBe(true);
    expect(ok({ ...row, line: 0 })).toBe(false);
    expect(ok({ ...row, reason: "r".repeat(500) })).toBe(true);
    expect(ok({ ...row, reason: "r".repeat(501) })).toBe(false);
    expect(ok({ ...row, reason: "" })).toBe(false);
  });

  it("bounds an unconfirmed mutant's file and operator exactly", () => {
    const ok = accepts(unconfirmedSchema);
    const row = { file: "a.ts", line: 1, operator: "op", reason: "r" };
    expect(ok({ ...row, file: "a" })).toBe(true);
    expect(ok({ ...row, file: "" })).toBe(false);
    expect(ok({ ...row, file: "f".repeat(1024) })).toBe(true);
    expect(ok({ ...row, file: "f".repeat(1025) })).toBe(false);
    expect(ok({ ...row, operator: "o" })).toBe(true);
    expect(ok({ ...row, operator: "" })).toBe(false);
    expect(ok({ ...row, operator: "o".repeat(64) })).toBe(true);
    expect(ok({ ...row, operator: "o".repeat(65) })).toBe(false);
  });

  it("bounds the echoed planner small_depth at 1 and 16", () => {
    const depth = (small_depth: number) =>
      workspaceConfigSchema.safeParse({
        planner: { preset: "claude", small_depth, timeout_ms: 1, attempts: 1 },
      }).success;
    expect(depth(1)).toBe(true);
    expect(depth(0)).toBe(false);
    expect(depth(16)).toBe(true);
    expect(depth(17)).toBe(false);
  });
});
