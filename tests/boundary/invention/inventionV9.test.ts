import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  installFakeClaude,
  withEnv,
  withPath,
} from "../../fixtures/inventionV9FakeClaude.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { readLedger } from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const argvOf = async (file: string): Promise<string[][]> =>
  (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as string[]);

const isPlanner = (argv: string[]) => argv.includes("--json-schema");

/** A started, configured invention with the fake claude on a temp bin. */
const setup = async (refuseFirstFor?: string) => {
  const workspace = await createTestTempDirectory("rea-invention-v9-");
  const bin = await createTestTempDirectory("rea-invention-v9-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(
    bin,
    argvFile,
    refuseFirstFor === undefined ? {} : { refuseFirstFor },
  );
  must(
    await service.start({
      workspace,
      name: "wc",
      goal: "count lines, words and bytes",
    }),
  );
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude" },
      apply: true,
    })) as never,
  );
  return { workspace, bin, argvFile };
};

const decisionKinds = async (workspace: string) => {
  const ledger = await readLedger(workspace);
  return Object.fromEntries(
    Object.entries(ledger.nodes as Record<string, any>).map(([id, node]) => [
      id,
      node.decision?.kind,
    ]),
  );
};

describe("plan from a name with a fake claude planner", () => {
  it("decides the whole tree and runs claude read-only with a schema", async () => {
    const { workspace, bin, argvFile } = await setup();
    const planned = must(
      await withEnv("ANTHROPIC_API_KEY", undefined, () =>
        withPath(bin, () => service.plan({ workspace, apply: true })),
      ),
    );
    expect(planned.planned?.map((p) => p.node_id)).toEqual(["1", "1.1", "1.2"]);
    expect(planned.planned?.map((p) => p.attempts)).toEqual([1, 1, 1]);
    expect(planned.planned?.map((p) => p.decided)).toEqual([
      "split",
      "buildable",
      "buildable",
    ]);
    expect(await decisionKinds(workspace)).toEqual({
      "1": "split",
      "1.1": "buildable",
      "1.2": "buildable",
    });
    const ledger = await readLedger(workspace);
    expect(ledger.nodes["1.1"].decision.files).toEqual(["src/count-words.mjs"]);
    expect(ledger.nodes["1.2"].decision.depends_on).toEqual(["1.1"]);

    const calls = await argvOf(argvFile);
    expect(calls).toHaveLength(3);
    for (const argv of calls) {
      expect(isPlanner(argv)).toBe(true);
      expect(argv[argv.indexOf("--output-format") + 1]).toBe("json");
      expect(argv[argv.indexOf("--tools") + 1]).toBe("Read,Glob,Grep");
      expect(argv).not.toContain("--bare");
      // Without an API key, the user's own Claude Code setup is left out with --safe-mode.
      expect(argv).toContain("--safe-mode");
      const joined = argv.join(" ");
      expect(joined).not.toContain("--dangerously-skip-permissions");
      expect(joined).not.toContain("bypassPermissions");
    }
  }, 180_000);

  it("adds --bare to the planner exactly when ANTHROPIC_API_KEY is set", async () => {
    const { workspace, bin, argvFile } = await setup();
    must(
      await withEnv("ANTHROPIC_API_KEY", "sk-test-not-real", () =>
        withPath(bin, () =>
          service.plan({ workspace, apply: true, max_nodes: 1 }),
        ),
      ),
    );
    const [call] = await argvOf(argvFile);
    expect(call).toContain("--bare");
    expect(call).not.toContain("--safe-mode");
    expect(call).toContain("--json-schema");
  }, 120_000);

  it("retries a refused decision and records the second attempt", async () => {
    const { workspace, bin, argvFile } = await setup("Format output");
    const planned = must(
      await withEnv("ANTHROPIC_API_KEY", undefined, () =>
        withPath(bin, () => service.plan({ workspace, apply: true })),
      ),
    );
    expect(planned.planned?.map((p) => [p.node_id, p.attempts])).toEqual([
      ["1", 1],
      ["1.1", 1],
      ["1.2", 2],
    ]);
    expect(planned.planned?.[2]?.decided).toBe("buildable");
    expect((await decisionKinds(workspace))["1.2"]).toBe("buildable");
    const calls = await argvOf(argvFile);
    expect(calls).toHaveLength(4);
    const retry = calls[3]![calls[3]!.indexOf("-p") + 1]!;
    expect(retry).toContain("Attempt 1 refused");
  }, 180_000);
});
