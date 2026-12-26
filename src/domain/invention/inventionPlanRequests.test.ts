import { describe, expect, it } from "vitest";
import {
  planInventionInputSchema,
  plannerConfigSchema,
} from "./inventionPlanRequests.js";

const accepts = (input: unknown) =>
  plannerConfigSchema.safeParse(input).success;

describe("planner config schema", () => {
  it("bounds each command word to 1..4096 characters", () => {
    expect(accepts({ command: ["x".repeat(4096)] })).toBe(true);
    expect(accepts({ command: ["x".repeat(4097)] })).toBe(false);
    expect(accepts({ command: [""] })).toBe(false);
  });

  it("bounds the command to 1..64 words", () => {
    expect(accepts({ command: Array.from({ length: 64 }, () => "x") })).toBe(
      true,
    );
    expect(accepts({ command: Array.from({ length: 65 }, () => "x") })).toBe(
      false,
    );
    expect(accepts({ command: [] })).toBe(false);
  });

  it("bounds the model to 1..64 characters", () => {
    expect(accepts({ preset: "claude", model: "m".repeat(64) })).toBe(true);
    expect(accepts({ preset: "claude", model: "m".repeat(65) })).toBe(false);
    expect(accepts({ preset: "claude", model: "" })).toBe(false);
  });

  it("bounds timeout_ms to 1000..3_600_000", () => {
    expect(accepts({ preset: "claude", timeout_ms: 1000 })).toBe(true);
    expect(accepts({ preset: "claude", timeout_ms: 999 })).toBe(false);
    expect(accepts({ preset: "claude", timeout_ms: 3_600_000 })).toBe(true);
    expect(accepts({ preset: "claude", timeout_ms: 3_600_001 })).toBe(false);
  });

  it("bounds attempts to 1..3", () => {
    expect(accepts({ preset: "claude", attempts: 1 })).toBe(true);
    expect(accepts({ preset: "claude", attempts: 0 })).toBe(false);
    expect(accepts({ preset: "claude", attempts: 3 })).toBe(true);
    expect(accepts({ preset: "claude", attempts: 4 })).toBe(false);
  });

  it("bounds concurrency to 1..3 and defaults it to 1", () => {
    expect(accepts({ preset: "claude", concurrency: 0 })).toBe(false);
    expect(accepts({ preset: "claude", concurrency: 1 })).toBe(true);
    expect(accepts({ preset: "claude", concurrency: 3 })).toBe(true);
    expect(accepts({ preset: "claude", concurrency: 4 })).toBe(false);
    expect(accepts({ preset: "claude", concurrency: 1.5 })).toBe(false);
    expect(plannerConfigSchema.parse({ preset: "claude" }).concurrency).toBe(1);
  });

  it("defaults timeout_ms to 600000 and attempts to 2", () => {
    expect(plannerConfigSchema.parse({ preset: "claude" })).toEqual({
      preset: "claude",
      concurrency: 1,
      timeout_ms: 600_000,
      attempts: 2,
    });
  });

  it("requires exactly one of command and preset", () => {
    expect(accepts({})).toBe(false);
    expect(accepts({ command: ["x"], preset: "claude" })).toBe(false);
  });

  it("defaults an explicit panel and bounds its size", () => {
    const planner = { preset: "claude" };
    expect(plannerConfigSchema.parse({ ...planner, panel: {} }).panel).toEqual({
      size: 3,
      depth: 1,
    });
    expect(accepts({ ...planner, panel: { size: 6 } })).toBe(false);
  });
});

describe("plan request schema", () => {
  const workspace = "/tmp/ws";
  const parse = (extra: Record<string, unknown>) =>
    planInventionInputSchema.safeParse({ workspace, ...extra });

  it("defaults apply to false and max_nodes to 50", () => {
    expect(planInventionInputSchema.parse({ workspace })).toEqual({
      workspace,
      apply: false,
      max_nodes: 50,
    });
  });

  it("bounds max_nodes to 1..500", () => {
    expect(parse({ max_nodes: 1 }).success).toBe(true);
    expect(parse({ max_nodes: 0 }).success).toBe(false);
    expect(parse({ max_nodes: 500 }).success).toBe(true);
    expect(parse({ max_nodes: 501 }).success).toBe(false);
  });

  it("bounds node_ids to 1..500 entries", () => {
    const ids = (n: number) => Array.from({ length: n }, () => "1");
    expect(parse({ node_ids: ids(500) }).success).toBe(true);
    expect(parse({ node_ids: ids(501) }).success).toBe(false);
    expect(parse({ node_ids: [] }).success).toBe(false);
  });

  it("accepts a panel override and the nested option", () => {
    const panel = { size: 1, depth: 0 };
    expect(parse({ panel, nested: true })).toMatchObject({
      success: true,
      data: { panel, nested: true },
    });
    expect(parse({ panel: { depth: 9 } }).success).toBe(false);
    expect(parse({ nested: "yes" }).success).toBe(false);
  });
});

describe("planner config run cap and small model", () => {
  it("bounds max_run_usd to above 0 and at most 1000", () => {
    expect(accepts({ preset: "claude", max_run_usd: 0.01 })).toBe(true);
    expect(accepts({ preset: "claude", max_run_usd: 1000 })).toBe(true);
    expect(accepts({ preset: "claude", max_run_usd: 0 })).toBe(false);
    expect(accepts({ preset: "claude", max_run_usd: 1000.5 })).toBe(false);
  });

  it("bounds small_model to 1..64 characters and small_depth to 1..16", () => {
    expect(accepts({ preset: "claude", small_model: "h" })).toBe(true);
    expect(accepts({ preset: "claude", small_model: "" })).toBe(false);
    expect(accepts({ preset: "claude", small_model: "x".repeat(65) })).toBe(
      false,
    );
    expect(accepts({ preset: "claude", small_depth: 1 })).toBe(true);
    expect(accepts({ preset: "claude", small_depth: 16 })).toBe(true);
    expect(accepts({ preset: "claude", small_depth: 0 })).toBe(false);
    expect(accepts({ preset: "claude", small_depth: 17 })).toBe(false);
  });

  it("leaves all three unset by default", () => {
    const parsed = plannerConfigSchema.parse({ preset: "claude" });
    expect(parsed).not.toHaveProperty("small_model");
    expect(parsed).not.toHaveProperty("small_depth");
    expect(parsed).not.toHaveProperty("max_run_usd");
  });
});
