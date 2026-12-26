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
} from "../../fixtures/inventionV9FakeClaude.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { readLedger } from "../../fixtures/inventionV7Harness.js";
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

const costOf = (argv: string[]) =>
  isPlanner(argv) ? FAKE_PLANNER_COST_USD : FAKE_BUILDER_COST_USD;

const fakeEnvironment = async () => {
  const workspace = await createTestTempDirectory("rea-invention-v10-");
  const bin = await createTestTempDirectory("rea-invention-v10-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile);
  return { workspace, bin, argvFile };
};

const inClaudeEnvironment = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

describe("invent from an empty workspace with a fake claude", () => {
  it("writes a node project, completes, and reports the summed spend", async () => {
    const { workspace, bin, argvFile } = await fakeEnvironment();
    const done = await inClaudeEnvironment(bin, async () =>
      must(
        await service.invent({
          workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
        }),
      ),
    );
    expect(done.phase).toBe("complete");
    expect(done.verification?.ok).toBe(true);
    expect(existsSync(join(workspace, "package.json"))).toBe(true);
    const manifest = JSON.parse(
      await readFile(join(workspace, "package.json"), "utf8"),
    ) as { scripts?: { test?: string } };
    expect(manifest.scripts?.test).toContain("node --test");

    const calls = await argvOf(argvFile);
    expect(calls.length).toBeGreaterThan(0);
    expect(done.spend?.runs).toBe(calls.length);
    const expected = calls.reduce((sum, argv) => sum + costOf(argv), 0);
    expect(done.spend?.usd).toBeCloseTo(expected, 6);
    expect(done.spend?.input_tokens).toBe(calls.length * 10);
    expect(done.spend?.output_tokens).toBe(calls.length * 5);
  }, 300_000);

  it("refuses before any claude run when no runner is given or detected", async () => {
    const { workspace, bin, argvFile } = await fakeEnvironment();
    const result = await inClaudeEnvironment(bin, () =>
      service.invent({ workspace, name: "wc", goal: "count words" }),
    );
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toMatch(/--runner/u);
    expect(await argvOf(argvFile)).toEqual([]);
  }, 120_000);

  it("stops before the next run once the budget is reached", async () => {
    const { workspace, bin, argvFile } = await fakeEnvironment();
    const maxUsd = 1;
    const result = await inClaudeEnvironment(bin, async () =>
      must(
        await service.invent({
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
    expect(first).toContain("budget");
    expect(first).toContain("spend");
    expect(first).toContain(maxUsd.toFixed(2));

    const calls = await argvOf(argvFile);
    expect(result.spend?.runs).toBe(calls.length);
    expect(result.spend?.usd).toBeGreaterThanOrEqual(maxUsd);
    // Every run but the last started below the budget; the last one is the one that crossed it.
    const beforeLast = calls
      .slice(0, -1)
      .reduce((sum, argv) => sum + costOf(argv), 0);
    expect(beforeLast).toBeLessThan(maxUsd);
    const total = beforeLast + costOf(calls[calls.length - 1]!);
    expect(total).toBeGreaterThanOrEqual(maxUsd);
  }, 300_000);
});

describe("planner concurrency", () => {
  const planWith = async (concurrency: number) => {
    const { workspace, bin, argvFile } = await fakeEnvironment();
    must(await service.start({ workspace, name: "wc", goal: "count words" }));
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        planner: { preset: "claude", concurrency },
        apply: true,
      })) as never,
    );
    const planned = await inClaudeEnvironment(bin, async () =>
      must(await service.plan({ workspace, apply: true })),
    );
    const ledger = await readLedger(workspace);
    const decisions = Object.fromEntries(
      Object.entries(ledger.nodes as Record<string, any>).map(([id, node]) => [
        id,
        node.decision,
      ]),
    );
    return { planned, decisions, calls: await argvOf(argvFile) };
  };

  it("decides every node with concurrency 2 as with concurrency 1", async () => {
    const one = await planWith(1);
    const two = await planWith(2);
    expect(Object.keys(two.decisions).sort()).toEqual(["1", "1.1", "1.2"]);
    expect(two.decisions).toEqual(one.decisions);
    for (const decision of Object.values(two.decisions)) {
      expect(decision).toBeDefined();
    }
    expect(
      [...(two.planned.planned ?? [])].map((p) => p.node_id).sort(),
    ).toEqual(["1", "1.1", "1.2"]);
    expect(two.planned.planned?.every((p) => p.decided !== undefined)).toBe(
      true,
    );
    expect(two.calls).toHaveLength(one.calls.length);
    expect(two.planned.spend?.runs).toBe(two.calls.length);
  }, 300_000);
});
