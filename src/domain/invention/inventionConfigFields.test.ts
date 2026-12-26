import { describe, expect, it } from "vitest";
import { configureInventionInputSchema } from "./inventionMaintenanceRequests.js";
import { workspaceConfigSchema } from "./inventionMaintenanceResults.js";

const base = { workspace: "/w" };
const batch = {
  args: ["--reporter=json", "--outputFile={report}"],
  format: "vitest-json" as const,
};

describe("configure request: batch, builder and registries", () => {
  it("parses a batch, defaults builder fields and keeps registries", () => {
    const parsed = configureInventionInputSchema.parse({
      ...base,
      test_runner: { command: ["npx", "vitest", "run"], batch },
      builder: { command: ["claude", "-p"] },
      registries: ["npm", "github"],
    });
    expect(parsed.test_runner?.batch).toEqual(batch);
    expect(parsed.builder).toEqual({
      command: ["claude", "-p"],
      concurrency: 1,
      timeout_ms: 600_000,
      attempts: 2,
    });
    expect(parsed.registries).toEqual(["npm", "github"]);
  });

  it("keeps small_model and small_loc, leaving small_loc unset by default", () => {
    const parsed = configureInventionInputSchema.parse({
      ...base,
      builder: { preset: "claude", small_model: "haiku" },
    });
    expect(parsed.builder?.small_model).toBe("haiku");
    expect(parsed.builder).not.toHaveProperty("small_loc");
    const plain = configureInventionInputSchema.parse({
      ...base,
      builder: { preset: "claude" },
    });
    expect(plain.builder).not.toHaveProperty("small_model");
  });

  it.each([
    ["an empty small_model", { small_model: "" }],
    ["a 65 character small_model", { small_model: "m".repeat(65) }],
    ["small_loc 0", { small_loc: 0 }],
    ["small_loc 121", { small_loc: 121 }],
  ])("rejects %s", (_name, extra) => {
    expect(
      configureInventionInputSchema.safeParse({
        ...base,
        builder: { preset: "claude", ...extra },
      }).success,
    ).toBe(false);
  });

  it("parses small_model and small_loc in the config result", () => {
    const parsed = workspaceConfigSchema.parse({
      builder: {
        preset: "claude",
        small_model: "haiku",
        small_loc: 30,
        concurrency: 1,
        timeout_ms: 1000,
        attempts: 2,
      },
    });
    expect(parsed.builder?.small_loc).toBe(30);
  });

  it("bounds max_run_usd on the builder and parses the new planner fields in the result", () => {
    const withCap = (max_run_usd: number) =>
      configureInventionInputSchema.safeParse({
        ...base,
        builder: { preset: "claude", max_run_usd },
      }).success;
    expect(withCap(0.01)).toBe(true);
    expect(withCap(1000)).toBe(true);
    expect(withCap(0)).toBe(false);
    expect(withCap(1001)).toBe(false);
    const parsed = workspaceConfigSchema.parse({
      builder: {
        preset: "claude",
        max_run_usd: 3,
        concurrency: 1,
        timeout_ms: 1000,
        attempts: 2,
      },
      planner: {
        preset: "claude",
        small_model: "haiku",
        small_depth: 2,
        max_run_usd: 1,
        timeout_ms: 1000,
        attempts: 2,
      },
    });
    expect(parsed.builder?.max_run_usd).toBe(3);
    expect(parsed.planner).toMatchObject({ small_depth: 2, max_run_usd: 1 });
  });

  it("leaves the new fields out when not given", () => {
    const parsed = configureInventionInputSchema.parse(base);
    expect(parsed).not.toHaveProperty("builder");
    expect(parsed).not.toHaveProperty("registries");
  });

  it.each([
    [
      "an empty batch args list",
      { test_runner: { command: ["t"], batch: { ...batch, args: [] } } },
    ],
    [
      "33 batch args",
      {
        test_runner: {
          command: ["t"],
          batch: { ...batch, args: Array.from({ length: 33 }, () => "a") },
        },
      },
    ],
    [
      "an unknown report format",
      { test_runner: { command: ["t"], batch: { ...batch, format: "tap" } } },
    ],
    ["an empty builder command", { builder: { command: [] } }],
    ["neither command nor preset", { builder: { concurrency: 2 } }],
    [
      "both command and preset",
      { builder: { command: ["b"], preset: "claude" } },
    ],
    ["an unknown preset", { builder: { preset: "gpt" } }],
    ["an empty model", { builder: { preset: "claude", model: "" } }],
    [
      "a 65 character model",
      { builder: { preset: "claude", model: "m".repeat(65) } },
    ],
    ["concurrency 4", { builder: { command: ["b"], concurrency: 4 } }],
    ["concurrency 0", { builder: { command: ["b"], concurrency: 0 } }],
    ["a timeout under 1000", { builder: { command: ["b"], timeout_ms: 999 } }],
    [
      "a timeout over an hour",
      { builder: { command: ["b"], timeout_ms: 3_600_001 } },
    ],
    ["attempts 4", { builder: { command: ["b"], attempts: 4 } }],
    ["an unknown registry", { registries: ["maven"] }],
    ["a duplicate registry", { registries: ["npm", "npm"] }],
  ])("refuses %s", (_name, extra) => {
    expect(
      configureInventionInputSchema.safeParse({ ...base, ...extra }).success,
    ).toBe(false);
  });
});

describe("builder preset", () => {
  it("parses a preset with a model and defaults the rest", () => {
    const parsed = configureInventionInputSchema.parse({
      ...base,
      builder: { preset: "claude", model: "opus" },
    });
    expect(parsed.builder).toEqual({
      preset: "claude",
      model: "opus",
      concurrency: 1,
      timeout_ms: 600000,
      attempts: 2,
    });
  });

  it("round trips a preset in the result config and refuses both or neither", () => {
    const preset = {
      preset: "claude",
      model: "sonnet",
      concurrency: 1,
      timeout_ms: 1000,
      attempts: 1,
    };
    expect(workspaceConfigSchema.parse({ builder: preset })).toEqual({
      builder: preset,
    });
    const { preset: _, ...neither } = preset;
    for (const builder of [{ ...preset, command: ["b"] }, neither])
      expect(workspaceConfigSchema.safeParse({ builder }).success).toBe(false);
  });
});

describe("workspace config result", () => {
  it("round trips batch, builder and registries", () => {
    const config = {
      test_runner: { command: ["t"], batch },
      builder: {
        command: ["b"],
        concurrency: 2,
        timeout_ms: 5000,
        attempts: 3,
      },
      registries: ["pypi", "crates"],
    };
    expect(workspaceConfigSchema.parse(config)).toEqual(config);
  });

  it("refuses an unknown registry and a bad batch format", () => {
    expect(workspaceConfigSchema.safeParse({ registries: ["x"] }).success).toBe(
      false,
    );
    expect(
      workspaceConfigSchema.safeParse({
        test_runner: { command: [], batch: { args: [], format: "x" } },
      }).success,
    ).toBe(false);
  });
});
