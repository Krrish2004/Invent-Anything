import { describe, expect, it } from "vitest";
import { inventInputSchema } from "./inventionInventRequests.js";

const workspace = "/tmp/ws";
const parse = (extra: Record<string, unknown>) =>
  inventInputSchema.safeParse({ workspace, name: "n", goal: "g", ...extra });

describe("invent request schema", () => {
  it("defaults max_nodes to 100, rounds to 20 and verify to true", () => {
    expect(parse({})).toMatchObject({
      success: true,
      data: { max_nodes: 100, rounds: 20, verify: true },
    });
  });

  it("bounds name to 1..200 characters", () => {
    expect(parse({ name: "n".repeat(200) }).success).toBe(true);
    expect(parse({ name: "n".repeat(201) }).success).toBe(false);
    expect(parse({ name: "" }).success).toBe(false);
  });

  it("bounds goal to 1..4000 characters", () => {
    expect(parse({ goal: "g".repeat(4000) }).success).toBe(true);
    expect(parse({ goal: "g".repeat(4001) }).success).toBe(false);
    expect(parse({ goal: "" }).success).toBe(false);
  });

  it("bounds max_nodes to 1..500", () => {
    expect(parse({ max_nodes: 500 }).success).toBe(true);
    expect(parse({ max_nodes: 501 }).success).toBe(false);
    expect(parse({ max_nodes: 1 }).success).toBe(true);
    expect(parse({ max_nodes: 0 }).success).toBe(false);
  });

  it("bounds rounds to 1..20", () => {
    expect(parse({ rounds: 20 }).success).toBe(true);
    expect(parse({ rounds: 21 }).success).toBe(false);
    expect(parse({ rounds: 1 }).success).toBe(true);
    expect(parse({ rounds: 0 }).success).toBe(false);
  });

  it("accepts kernel64, nested, repair and a bounded provider wait", () => {
    const options = {
      runner: "kernel64",
      nested: true,
      repair: true,
      wait_limit_minutes: 1440,
    };
    expect(parse(options)).toMatchObject({ success: true, data: options });
    expect(parse({ wait_limit_minutes: 1441 }).success).toBe(false);
    expect(parse({ wait_limit_minutes: 0 }).success).toBe(false);
    expect(parse({ nested: 1 }).success).toBe(false);
    expect(parse({ repair: "yes" }).success).toBe(false);
  });
});
