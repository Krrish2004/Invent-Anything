import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FAKE_BUILDER_COST_USD,
  FAKE_PLANNER_COST_USD,
  installFakeClaude,
  withEnv,
  withPath,
  type FakeClaudeOptions,
} from "../../fixtures/inventionV9FakeClaude.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const isPlanner = (argv: string[]) => argv.includes("--json-schema");

const argvOf = async (file: string): Promise<string[][]> => {
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as string[]);
};

const modelOf = (argv: string[]): string | undefined => {
  const at = argv.indexOf("--model");
  return at < 0 ? undefined : argv[at + 1];
};

const promptOf = (argv: string[]): string => argv[argv.indexOf("-p") + 1] ?? "";

const nodeOf = (argv: string[]): string | undefined =>
  /^# Plan node ([\d.]+):/mu.exec(promptOf(argv))?.[1];

const environment = async (options: FakeClaudeOptions = {}) => {
  const workspace = await createTestTempDirectory("rea-invention-v13-");
  const bin = await createTestTempDirectory("rea-invention-v13-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  return { workspace, bin, argvFile };
};

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

type Planner = Record<string, unknown>;

const configured = async (
  options: FakeClaudeOptions,
  planner: Planner,
  builder: Planner = {},
) => {
  const env = await environment(options);
  const { workspace } = env;
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude", ...planner },
      builder: { preset: "claude", ...builder },
      apply: true,
    })) as never,
  );
  return env;
};

describe("spend by kind", () => {
  it("splits an invent run's spend into planner and builder parts", async () => {
    const { workspace, bin, argvFile } = await environment();
    const done = must(
      await inClaude(bin, () =>
        service.invent({
          workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
        }),
      ),
    );
    expect(done.phase).toBe("complete");
    const calls = await argvOf(argvFile);
    const plannerRuns = calls.filter(isPlanner).length;
    const builderRuns = calls.length - plannerRuns;
    expect(plannerRuns).toBeGreaterThan(0);
    expect(builderRuns).toBeGreaterThan(0);

    const kinds = done.spend_by_kind;
    expect(kinds?.planner.runs).toBe(plannerRuns);
    expect(kinds?.planner.usd).toBeCloseTo(
      plannerRuns * FAKE_PLANNER_COST_USD,
      6,
    );
    expect(kinds?.builder.runs).toBe(builderRuns);
    expect(kinds?.builder.usd).toBeCloseTo(
      builderRuns * FAKE_BUILDER_COST_USD,
      6,
    );
    expect((kinds?.planner.usd ?? 0) + (kinds?.builder.usd ?? 0)).toBeCloseTo(
      done.spend?.usd ?? -1,
      6,
    );
    expect((kinds?.planner.runs ?? 0) + (kinds?.builder.runs ?? 0)).toBe(
      done.spend?.runs,
    );
  }, 300_000);
});

describe("small planner", () => {
  const smallPlanner = { small_model: "haiku", small_depth: 2 };

  it("plans depth-2 nodes with the small model and the root with the normal one", async () => {
    const { workspace, bin, argvFile } = await configured({}, smallPlanner);
    const done = must(
      await inClaude(bin, () => service.plan({ workspace, apply: true })),
    );
    const calls = (await argvOf(argvFile)).filter(isPlanner);
    const root = calls.find((argv) => nodeOf(argv) === "1");
    const deep = calls.filter((argv) => (nodeOf(argv) ?? "1") !== "1");
    expect(root).toBeDefined();
    expect(modelOf(root ?? [])).not.toBe("haiku");
    expect(deep.length).toBeGreaterThan(0);
    for (const argv of deep) expect(modelOf(argv)).toBe("haiku");

    const entries = done.planned ?? [];
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.model).toBe(
        entry.node_id === "1" ? modelOf(root ?? []) : "haiku",
      );
    }
  }, 300_000);

  it("retries a refused small-model plan with the normal model and counts the attempt", async () => {
    const { workspace, bin, argvFile } = await configured(
      { failPlannerModel: "haiku" },
      smallPlanner,
    );
    const done = must(
      await inClaude(bin, () => service.plan({ workspace, apply: true })),
    );
    const calls = (await argvOf(argvFile)).filter(isPlanner);
    const forNode = calls.filter((argv) => nodeOf(argv) === "1.1");
    expect(forNode.length).toBeGreaterThanOrEqual(2);
    expect(modelOf(forNode[0] ?? [])).toBe("haiku");
    expect(modelOf(forNode.at(-1) ?? [])).not.toBe("haiku");

    const entry = (done.planned ?? []).find((e) => e.node_id === "1.1");
    expect(entry).toBeDefined();
    expect(entry?.model).not.toBe("haiku");
    expect(entry?.attempts).toBe(forNode.length);
  }, 300_000);
});

describe("per-run dollar cap", () => {
  it("passes planner.max_run_usd and builder.max_run_usd to the claude runs", async () => {
    const { workspace, bin, argvFile } = await configured(
      {},
      { max_run_usd: 0.5 },
      { max_run_usd: 0.7 },
    );
    must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
    must(
      await inClaude(bin, () => service.dispatch({ workspace, apply: true })),
    );
    const calls = await argvOf(argvFile);
    const planners = calls.filter(isPlanner);
    const builders = calls.filter((argv) => !isPlanner(argv));
    expect(planners.length).toBeGreaterThan(0);
    expect(builders.length).toBeGreaterThan(0);
    const cap = (argv: string[]) => argv[argv.indexOf("--max-budget-usd") + 1];
    for (const argv of planners) {
      expect(argv).toContain("--max-budget-usd");
      expect(cap(argv)).toBe("0.5");
    }
    for (const argv of builders) {
      expect(argv).toContain("--max-budget-usd");
      expect(cap(argv)).toBe("0.7");
    }
  }, 300_000);
});

describe("per-model builder costs", () => {
  it("records builder_by_model and spend_by_model for a small builder", async () => {
    const { workspace, bin, argvFile } = await environment();
    must(await service.start({ workspace, name: "wc", goal: "count words" }));
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        planner: { preset: "claude" },
        builder: { preset: "claude", small_model: "haiku", small_loc: 30 },
        apply: true,
      })) as never,
    );
    const done = must(
      await inClaude(bin, () =>
        service.invent({
          workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
        }),
      ),
    );
    expect(done.phase).toBe("complete");
    const builders = (await argvOf(argvFile)).filter((a) => !isPlanner(a));
    const small = builders.filter((a) => modelOf(a) === "haiku").length;
    expect(small).toBeGreaterThan(0);

    const history = JSON.parse(
      await readFile(join(workspace, ".ia", "costs.json"), "utf8"),
    ) as {
      builder_by_model?: Record<string, { usd: number; runs: number }>;
    };
    expect(history.builder_by_model?.haiku?.runs).toBe(small);
    expect(history.builder_by_model?.haiku?.usd).toBeCloseTo(
      small * FAKE_BUILDER_COST_USD,
      6,
    );
    const byModelRuns = Object.values(history.builder_by_model ?? {}).reduce(
      (sum, m) => sum + m.runs,
      0,
    );
    expect(byModelRuns).toBe(builders.length);

    const withModel = (done.dispatched ?? []).filter(
      (entry) => entry.spend_by_model?.haiku !== undefined,
    );
    expect(withModel.length).toBeGreaterThan(0);
    expect(
      withModel.reduce((n, e) => n + (e.spend_by_model?.haiku?.runs ?? 0), 0),
    ).toBe(small);
  }, 300_000);
});
