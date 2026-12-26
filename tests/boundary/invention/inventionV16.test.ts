import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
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

const modelOf = (argv: string[]) => argv[argv.indexOf("--model") + 1];
const promptOf = (argv: string[]) => argv[argv.indexOf("-p") + 1] ?? "";

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

const seedHistory = async (workspace: string, history: object) => {
  await mkdir(join(workspace, ".ia"), { recursive: true });
  await writeFile(
    join(workspace, ".ia", "costs.json"),
    JSON.stringify({
      planner: { usd: 0.1, runs: 10 },
      builder: { usd: 0.1, runs: 10 },
      ...history,
    }),
  );
};

const configured = async (
  options: FakeClaudeOptions,
  config: { builder?: object; planner?: object; history?: object },
) => {
  const workspace = await createTestTempDirectory("rea-invention-v16-");
  const bin = await createTestTempDirectory("rea-invention-v16-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude", ...config.planner },
      builder: { preset: "claude", ...config.builder },
      apply: true,
    })) as never,
  );
  if (config.history !== undefined)
    await seedHistory(workspace, config.history);
  return { workspace, bin, argvFile };
};

const invent = (workspace: string, bin: string) =>
  inClaude(bin, () =>
    service.invent({
      workspace,
      name: "wc",
      goal: "count words",
      runner: "node",
    }),
  );

const smallBuilder = { small_model: "haiku", small_loc: 40 } as const;

/** The model each builder run of `title` started on, in order. */
const builderModelsFor = async (argvFile: string, title: string) =>
  (await argvOf(argvFile))
    .filter((a) => !isPlanner(a))
    .filter((a) => promptOf(a).includes(`: ${title}\n`))
    .map(modelOf);

describe("builder routing by record", () => {
  it("sends a 70-line leaf to haiku when haiku has a good record", async () => {
    const { workspace, bin, argvFile } = await configured(
      { locByTitle: { "Count words": 70 } },
      {
        builder: { ...smallBuilder },
        history: {
          builder_by_model: { haiku: { usd: 0.05, runs: 10, passed: 9 } },
        },
      },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");
    expect(done.small_loc_used?.limit).toBe(80);
    expect(done.small_loc_used?.reason).toContain("haiku");
    expect(done.small_loc_used?.reason).toContain("9 of 10");
    const models = await builderModelsFor(argvFile, "Count words");
    expect(models[0]).toBe("haiku");
  }, 300_000);

  it("keeps the same leaf on the normal model without history", async () => {
    const { workspace, bin, argvFile } = await configured(
      { locByTitle: { "Count words": 70 } },
      { builder: { ...smallBuilder } },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");
    expect(done.small_loc_used?.limit).toBe(40);
    const models = await builderModelsFor(argvFile, "Count words");
    expect(models).toHaveLength(1);
    expect(models[0]).not.toBe("haiku");
  }, 300_000);

  it("narrows the limit on a bad record, so a 30-line leaf runs on sonnet", async () => {
    const { workspace, bin, argvFile } = await configured(
      { locByTitle: { "Count words": 30 } },
      {
        builder: { ...smallBuilder, model: "sonnet" },
        history: {
          builder_by_model: { haiku: { usd: 0.05, runs: 10, passed: 3 } },
        },
      },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");
    expect(done.small_loc_used?.limit).toBe(20);
    const models = await builderModelsFor(argvFile, "Count words");
    expect(models[0]).toBe("sonnet");
  }, 300_000);
});

const planModels = async (argvFile: string) => {
  const planners = (await argvOf(argvFile)).filter(isPlanner);
  return planners.map((argv) => ({
    node: /^# Plan node ([\d.]+):/mu.exec(promptOf(argv))?.[1],
    model: modelOf(argv),
  }));
};

describe("planner depth by record", () => {
  it("plans depth-2 nodes on haiku, never the root", async () => {
    const { workspace, bin, argvFile } = await configured(
      {},
      {
        planner: { small_model: "haiku", small_depth: 3 },
        history: {
          planner_by_model: { haiku: { usd: 0.02, runs: 10, decided: 10 } },
        },
      },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");
    expect(done.small_depth_used?.depth).toBe(2);
    const runs = await planModels(argvFile);
    const root = runs.filter((r) => r.node === "1");
    expect(root.length).toBeGreaterThan(0);
    expect(root.every((r) => r.model !== "haiku")).toBe(true);
    const children = runs.filter((r) => r.node === "1.1" || r.node === "1.2");
    expect(children.length).toBeGreaterThanOrEqual(2);
    expect(children.every((r) => r.model === "haiku")).toBe(true);
  }, 300_000);
});

describe("the record is written", () => {
  it("stores planner runs and decided per model, and planned entries carry spend_by_model", async () => {
    const { workspace, bin } = await configured(
      {},
      { planner: { small_model: "haiku", small_depth: 2 } },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");
    const history = JSON.parse(
      await readFile(join(workspace, ".ia", "costs.json"), "utf8"),
    ) as {
      planner_by_model?: Record<string, { runs: number; decided: number }>;
    };
    const byModel = history.planner_by_model ?? {};
    expect(Object.keys(byModel).length).toBeGreaterThanOrEqual(1);
    for (const seen of Object.values(byModel)) {
      expect(seen.runs).toBeGreaterThan(0);
      expect(seen.decided).toBeGreaterThan(0);
    }
    expect(byModel.haiku?.runs).toBe(2);
    expect(byModel.haiku?.decided).toBe(2);
    const planned = done.planned ?? [];
    expect(planned.length).toBeGreaterThan(0);
    for (const entry of planned)
      expect(Object.keys(entry.spend_by_model ?? {}).length).toBeGreaterThan(0);
  }, 300_000);
});
