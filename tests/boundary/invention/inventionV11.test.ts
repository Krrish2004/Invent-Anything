import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { registerInventionMaintenanceCommands } from "../../../src/cli/inventionMaintenanceCommands.js";
import {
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

const modelOf = (argv: string[]) => argv[argv.indexOf("--model") + 1];

/** The builder runs' argv, tagged with the leaf name from the brief. */
const buildersByLeaf = (calls: string[][]) =>
  calls
    .filter((argv) => !isPlanner(argv))
    .map((argv) => ({
      name: /^# Node [\d.]+: (.+)$/mu.exec(
        argv[argv.indexOf("-p") + 1] ?? "",
      )?.[1],
      model: modelOf(argv),
    }));

const environment = async (options: FakeClaudeOptions = {}) => {
  const workspace = await createTestTempDirectory("rea-invention-v11-");
  const bin = await createTestTempDirectory("rea-invention-v11-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  return { workspace, bin, argvFile };
};

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

/** Plan "wc" into a small leaf (Count words) and a large one (Format output). */
const planned = async (options: FakeClaudeOptions) => {
  const env = await environment({
    locByTitle: { "Count words": 20, "Format output": 100 },
    ...options,
  });
  const { workspace, bin } = env;
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude" },
      builder: {
        preset: "claude",
        small_model: "haiku",
        small_loc: 40,
        attempts: 2,
      },
      apply: true,
    })) as never,
  );
  must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
  return env;
};

describe("model routing by leaf size", () => {
  it("builds the small leaf with the small model and the large one with the normal model", async () => {
    const { workspace, bin, argvFile } = await planned({});
    const done = must(
      await inClaude(bin, () => service.dispatch({ workspace, apply: true })),
    );
    const byLeaf = buildersByLeaf(await argvOf(argvFile));
    expect(byLeaf).toHaveLength(2);
    const small = byLeaf.find((b) => b.name === "Count words");
    const large = byLeaf.find((b) => b.name === "Format output");
    expect(small?.model).toBe("haiku");
    expect(large?.model).toBeDefined();
    expect(large?.model).not.toBe("haiku");

    const entries = done.dispatched ?? [];
    expect(entries.every((entry) => entry.passed)).toBe(true);
    const smallEntry = entries.find((entry) => entry.node_id === "1.1");
    const largeEntry = entries.find((entry) => entry.node_id === "1.2");
    expect(smallEntry?.models).toEqual(["haiku"]);
    expect(largeEntry?.models).toEqual([large?.model]);
  }, 300_000);

  it("retries a failed small-model attempt with the normal model", async () => {
    const { workspace, bin, argvFile } = await planned({
      failBuilderModel: "haiku",
    });
    const done = must(
      await inClaude(bin, () => service.dispatch({ workspace, apply: true })),
    );
    const small = buildersByLeaf(await argvOf(argvFile)).filter(
      (b) => b.name === "Count words",
    );
    expect(small).toHaveLength(2);
    expect(small[0]?.model).toBe("haiku");
    expect(small[1]?.model).toBeDefined();
    expect(small[1]?.model).not.toBe("haiku");

    const entry = (done.dispatched ?? []).find((e) => e.node_id === "1.1");
    expect(entry?.passed).toBe(true);
    expect(entry?.attempts).toBe(2);
    expect(entry?.models).toEqual(["haiku", small[1]?.model]);
  }, 300_000);
});

describe("predictive budget", () => {
  it("does not start a run whose estimate would cross max_usd", async () => {
    const { workspace, bin, argvFile } = await environment();
    const maxUsd = 0.4;
    const result = must(
      await inClaude(bin, () =>
        service.invent({
          workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
          max_usd: maxUsd,
        }),
      ),
    );
    expect(result.phase).not.toBe("complete");
    const first = result.limitations?.[0] ?? "";
    expect(first).toContain("The next claude run would cost about $");
    expect(first).toContain(maxUsd.toFixed(2));

    const calls = await argvOf(argvFile);
    expect(calls).toHaveLength(1);
    expect(isPlanner(calls[0]!)).toBe(true);
    expect(result.spend?.runs).toBe(1);
    expect(result.spend?.usd).toBeCloseTo(FAKE_PLANNER_COST_USD, 6);
    expect(result.spend!.usd + FAKE_PLANNER_COST_USD).toBeGreaterThan(maxUsd);
  }, 300_000);
});

const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-invention-v11", { version: "0", sync: false });
  registerInventionMaintenanceCommands(cli, pino({ level: "silent" }));
  let stdout = "";
  let exitCode = 0;
  await cli.serve([...argv, "--json"], {
    env: {},
    exit: (code) => {
      exitCode = code;
    },
    stdout: (text) => {
      stdout += text;
    },
  });
  return {
    exitCode: exitCode || Number(process.exitCode ?? 0),
    json: JSON.parse(stdout) as Record<string, unknown>,
  };
};

describe("configure-invention with small_model", () => {
  beforeEach(() => {
    process.exitCode = undefined;
  });
  afterEach(() => {
    process.exitCode = undefined;
  });

  it("accepts small_model and small_loc and echoes them", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v11-cli-");
    const builder = { preset: "claude", small_model: "haiku", small_loc: 30 };
    const result = await serve([
      "configure-invention",
      JSON.stringify({ workspace, builder, apply: true }),
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.json["config"]).toMatchObject({ builder });
    const written = JSON.parse(
      await readFile(join(workspace, ".ia", "config.json"), "utf8"),
    ) as { builder: typeof builder };
    expect(written.builder).toMatchObject(builder);
  }, 60_000);
});
