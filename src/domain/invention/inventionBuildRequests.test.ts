import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  inspectInventionInputSchema,
  submitInventionBuildInputSchema,
  type InspectInventionInput,
  type SubmitInventionBuildInput,
} from "./inventionBuildRequests.js";

const workspace = "/tmp/ws";

describe("submit build request schema", () => {
  const base = { workspace, node_id: "1.1", test_command: ["node", "t.js"] };

  it("takes require_mutation with defaults and an agent", () => {
    const parsed = submitInventionBuildInputSchema.parse({
      ...base,
      agent: "b1",
      require_mutation: {},
    });
    expect(parsed.agent).toBe("b1");
    expect(parsed.require_mutation).toEqual({ min_score: 0.6, max_mutants: 8 });
    expect(submitInventionBuildInputSchema.parse(base)).not.toHaveProperty(
      "require_mutation",
    );
  });

  it("takes a bounded require_mutation.ignore list", () => {
    const entry = { file: "a.ts", line: 2, operator: "if-negate", reason: "r" };
    const parse = (ignore: unknown) =>
      submitInventionBuildInputSchema.safeParse({
        ...base,
        require_mutation: { ignore },
      });
    expect(parse([entry]).success).toBe(true);
    expect(parse(Array.from({ length: 64 }, () => entry)).success).toBe(true);
    expect(parse(Array.from({ length: 65 }, () => entry)).success).toBe(false);
    expect(parse([{ ...entry, line: 0 }]).success).toBe(false);
  });

  it("bounds require_mutation and agent", () => {
    for (const bad of [
      { require_mutation: { min_score: 1.1 } },
      { require_mutation: { min_score: -0.1 } },
      { require_mutation: { max_mutants: 0 } },
      { require_mutation: { max_mutants: 21 } },
      { require_mutation: { extra: 1 } },
      { agent: "" },
      { agent: "x".repeat(65) },
    ])
      expect(
        submitInventionBuildInputSchema.safeParse({ ...base, ...bad }).success,
      ).toBe(false);
  });

  it("accepts the waves, report and claims views", () => {
    for (const view of ["waves", "report", "claims"])
      expect(inspectInventionInputSchema.parse({ workspace, view }).view).toBe(
        view,
      );
  });

  it("applies build defaults and bounds", () => {
    expect(submitInventionBuildInputSchema.parse(base)).toMatchObject({
      files: [],
      test_files: [],
      timeout_ms: 300_000,
    });
    for (const bad of [
      { test_command: [] },
      { test_command: [""] },
      { timeout_ms: 999 },
      { timeout_ms: 3_600_001 },
      { files: [""] },
    ]) {
      expect(
        submitInventionBuildInputSchema.safeParse({ ...base, ...bad }).success,
      ).toBe(false);
    }
  });

  it("lets test_command be omitted and allows 2048 test files and arguments", () => {
    const { test_command: _omitted, ...bare } = base;
    expect(submitInventionBuildInputSchema.parse(bare)).not.toHaveProperty(
      "test_command",
    );
    const parse = (extra: object) =>
      submitInventionBuildInputSchema.safeParse({ ...base, ...extra }).success;
    expect([
      parse({ test_files: Array(2048).fill("a.test.ts") }),
      parse({ test_files: Array(2049).fill("a.test.ts") }),
      parse({ test_command: Array(2048).fill("a") }),
      parse({ test_command: Array(2049).fill("a") }),
      parse({ files: Array(65).fill("a.ts") }),
    ]).toEqual([true, false, true, false, false]);
  });

  it("defaults edited_files and require_red", () => {
    const parsed = submitInventionBuildInputSchema.parse(base);
    expect(parsed.edited_files).toEqual([]);
    expect(parsed.require_red).toBe(false);
    expect(parsed).not.toHaveProperty("expected_revision");
  });

  it("takes edited_files, require_red and expected_revision", () => {
    const parsed = submitInventionBuildInputSchema.parse({
      ...base,
      edited_files: ["src/a.ts"],
      require_red: true,
      expected_revision: 7,
    });
    expect(parsed).toMatchObject({
      edited_files: ["src/a.ts"],
      require_red: true,
      expected_revision: 7,
    });
  });

  it("refuses bad new fields", () => {
    for (const bad of [
      { edited_files: [""] },
      { edited_files: Array(65).fill("a.ts") },
      { require_red: "yes" },
      { expected_revision: 0 },
    ]) {
      expect(
        submitInventionBuildInputSchema.safeParse({ ...base, ...bad }).success,
      ).toBe(false);
    }
  });

  it("exposes the parsed input type", () => {
    const parsed: SubmitInventionBuildInput =
      submitInventionBuildInputSchema.parse(base);
    expect(parsed.node_id).toBe("1.1");
  });
});

describe("inspect request schema", () => {
  it("applies inspect defaults", () => {
    expect(inspectInventionInputSchema.parse({ workspace })).toEqual({
      workspace,
      view: "summary",
      verify_files: false,
      limit: 50,
    });
  });

  it("accepts every view", () => {
    for (const view of [
      "summary",
      "tree",
      "node",
      "brief",
      "diagram",
      "history",
      "architecture",
    ]) {
      expect(
        inspectInventionInputSchema.safeParse({ workspace, view }).success,
      ).toBe(true);
    }
    expect(
      inspectInventionInputSchema.safeParse({ workspace, view: "x" }).success,
    ).toBe(false);
  });

  it("bounds limit from 1 to 500 integers", () => {
    const ok = (limit: unknown) =>
      inspectInventionInputSchema.safeParse({ workspace, limit }).success;
    expect(ok(1)).toBe(true);
    expect(ok(500)).toBe(true);
    expect(ok(0)).toBe(false);
    expect(ok(501)).toBe(false);
    expect(ok(1.5)).toBe(false);
  });

  it("keeps node_id optional and checked", () => {
    const parsed: InspectInventionInput = inspectInventionInputSchema.parse({
      workspace,
      view: "node",
      node_id: "1.2",
    });
    expect(parsed.node_id).toBe("1.2");
    expect(
      inspectInventionInputSchema.safeParse({ workspace, node_id: "7" })
        .success,
    ).toBe(false);
  });

  it("refuses a relative workspace", () => {
    expect(
      inspectInventionInputSchema.safeParse({ workspace: "rel" }).success,
    ).toBe(false);
  });
});

describe("build request JSON Schema", () => {
  it("converts", () => {
    for (const schema of [
      submitInventionBuildInputSchema,
      inspectInventionInputSchema,
    ]) {
      expect(() => z.toJSONSchema(schema)).not.toThrow();
    }
  });
});

describe("submit build request limits", () => {
  const base = { workspace, node_id: "1.1", test_command: ["node", "t.js"] };
  const parse = (patch: object) =>
    submitInventionBuildInputSchema.safeParse({ ...base, ...patch }).success;

  it("bounds max_mutants to 1 through 20", () => {
    const mutants = (max_mutants: number) =>
      parse({ require_mutation: { max_mutants } });
    expect([mutants(1), mutants(20), mutants(0), mutants(21)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("bounds each test_command item to 4096 characters", () => {
    expect([
      parse({ test_command: ["x".repeat(4096)] }),
      parse({ test_command: ["x".repeat(4097)] }),
      parse({ test_command: [""] }),
    ]).toEqual([true, false, false]);
  });

  it("bounds test_command to 1 through 2048 items", () => {
    const items = (count: number) => Array.from({ length: count }, () => "a");
    expect([
      parse({ test_command: items(1) }),
      parse({ test_command: items(2048) }),
      parse({ test_command: items(0) }),
      parse({ test_command: items(2049) }),
    ]).toEqual([true, true, false, false]);
  });
});
