import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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
import {
  know,
  leaf,
  put,
  readLedger,
} from "../../fixtures/inventionV7Harness.js";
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

const environment = async (options: FakeClaudeOptions = {}) => {
  const workspace = await createTestTempDirectory("rea-invention-v12-");
  const bin = await createTestTempDirectory("rea-invention-v12-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  return { workspace, bin, argvFile };
};

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

const costsPath = (workspace: string) => join(workspace, ".ia", "costs.json");

describe("remembered costs", () => {
  it("writes per-kind history and lets a second workspace refuse a run it cannot afford", async () => {
    const first = await environment();
    const done = must(
      await inClaude(first.bin, () =>
        service.invent({
          workspace: first.workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
        }),
      ),
    );
    expect(done.phase).toBe("complete");
    const calls = await argvOf(first.argvFile);
    const plannerRuns = calls.filter(isPlanner).length;
    const builderRuns = calls.length - plannerRuns;
    expect(plannerRuns).toBeGreaterThan(0);
    expect(builderRuns).toBeGreaterThan(0);

    const raw = await readFile(costsPath(first.workspace), "utf8");
    const history = JSON.parse(raw) as {
      planner: { usd: number; runs: number };
      builder: { usd: number; runs: number };
    };
    expect(history.planner.runs).toBe(plannerRuns);
    expect(history.planner.usd).toBeCloseTo(
      plannerRuns * FAKE_PLANNER_COST_USD,
      6,
    );
    expect(history.builder.runs).toBe(builderRuns);
    expect(history.builder.usd).toBeCloseTo(
      builderRuns * FAKE_BUILDER_COST_USD,
      6,
    );

    const second = await environment();
    await mkdir(join(second.workspace, ".ia"), { recursive: true });
    await writeFile(costsPath(second.workspace), raw);
    const maxUsd = FAKE_PLANNER_COST_USD * 0.8;
    const stopped = must(
      await inClaude(second.bin, () =>
        service.invent({
          workspace: second.workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
          max_usd: maxUsd,
        }),
      ),
    );
    expect(stopped.phase).not.toBe("complete");
    expect(await argvOf(second.argvFile)).toEqual([]);
    const limitation = stopped.limitations?.[0] ?? "";
    expect(limitation).toContain("The next claude run would cost about $");
    expect(limitation).toContain(FAKE_PLANNER_COST_USD.toFixed(2));
    expect(limitation).toContain(maxUsd.toFixed(2));
  }, 300_000);
});

const configured = async (options: FakeClaudeOptions, small: boolean) => {
  const env = await environment(options);
  const { workspace } = env;
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude" },
      builder: {
        preset: "claude",
        ...(small ? { small_model: "haiku", small_loc: 30 } : {}),
      },
      apply: true,
    })) as never,
  );
  return env;
};

const plannerPrompts = async (argvFile: string) =>
  (await argvOf(argvFile))
    .filter(isPlanner)
    .map((argv) => argv[argv.indexOf("-p") + 1] ?? "");

describe("small leaves in the planning brief", () => {
  it("tells the planner the small-leaf size when a small model is set", async () => {
    const { workspace, bin, argvFile } = await configured({}, true);
    must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
    const prompts = await plannerPrompts(argvFile);
    expect(prompts.length).toBeGreaterThan(0);
    for (const prompt of prompts) {
      expect(prompt).toContain("## Small leaves");
      expect(prompt).toContain("at most 30");
    }
  }, 300_000);

  it("leaves the section out without a small model", async () => {
    const { workspace, bin, argvFile } = await configured({}, false);
    must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
    const prompts = await plannerPrompts(argvFile);
    expect(prompts.length).toBeGreaterThan(0);
    for (const prompt of prompts)
      expect(prompt).not.toContain("## Small leaves");
  }, 300_000);
});

describe("planned tests are tests", () => {
  it("submits a planned test file as test_files, not files", async () => {
    const { workspace, bin } = await configured({ plannedTests: true }, false);
    must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
    const done = must(
      await inClaude(bin, () => service.dispatch({ workspace, apply: true })),
    );
    const entries = done.dispatched ?? [];
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.passed)).toBe(true);

    const ledger = await readLedger(workspace);
    const build = ledger.nodes["1.1"].build as {
      files: { path: string }[];
      test_files: { path: string }[];
    };
    expect(build.files.map((f) => f.path)).toEqual(["src/count-words.mjs"]);
    expect(build.test_files.map((f) => f.path)).toEqual([
      "src/count-words.test.mjs",
    ]);
  }, 300_000);
});

const pairSource = "export const pair = () => [1, 2];\n";
const pairTest = [
  'import { test } from "node:test";',
  'import assert from "node:assert/strict";',
  'import { pair } from "./pair.mjs";',
  'test("first", () => assert.equal(pair()[0], 1));',
  "",
].join("\n");

const pairBuilder = `import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("src", { recursive: true });
writeFileSync("src/pair.mjs", ${JSON.stringify(pairSource)});
writeFileSync("src/pair.test.mjs", ${JSON.stringify(pairTest)});
`;

describe("exact survivors", () => {
  it("names the one surviving site of a line with two n->n+1 sites", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v12-exact-");
    must(await service.start({ workspace, name: "Dispatch", goal: "a pair" }));
    await know(workspace, "1");
    must(
      await service.decide({
        workspace,
        node_id: "1",
        decision: leaf([], { files: ["src/pair.mjs"] }),
      }),
    );
    await put(workspace, "tools/fake-builder.mjs", pairBuilder);
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        builder: { command: ["node", "tools/fake-builder.mjs"], attempts: 1 },
        apply: true,
      })) as never,
    );
    must(await service.dispatch({ workspace, apply: true }));

    const surveyed = must(await service.survey({ workspace }));
    const row = surveyed.survey?.[0];
    expect(row).toMatchObject({ node_id: "1", mutants: 2, killed: 1 });

    const journal = (
      await readFile(join(workspace, ".ia", "survey.jsonl"), "utf8")
    )
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            survivors?: Record<string, unknown>[];
          },
      );
    const survivors = journal.at(-1)?.survivors ?? [];
    expect(survivors).toHaveLength(1);
    expect(survivors[0]).toMatchObject({
      file: "src/pair.mjs",
      line: 1,
      operator: "n->n+1",
      column: pairSource.indexOf("2") + 1,
      original: "2",
      replacement: "2 + 1",
    });
  }, 300_000);
});
