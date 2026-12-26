import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FAKE_PLANNER_COST_USD,
  installFakeClaude,
  withEnv,
  withPath,
  type FakeClaudeOptions,
} from "../../fixtures/inventionV9FakeClaude.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { git, put } from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

const environment = async (options: FakeClaudeOptions = {}) => {
  const workspace = await createTestTempDirectory("rea-invention-v14-");
  const bin = await createTestTempDirectory("rea-invention-v14-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  return { workspace, bin, argvFile };
};

const configure = async (workspace: string, planner: Record<string, unknown>) =>
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner,
      builder: { preset: "claude" },
      apply: true,
    })) as never,
  );

const started = async (options: FakeClaudeOptions = {}) => {
  const env = await environment(options);
  must(
    await service.start({
      workspace: env.workspace,
      name: "wc",
      goal: "count words",
    }),
  );
  return env;
};

describe("a planner that could not start", () => {
  it("stops after one try on a missing command, then completes once reconfigured", async () => {
    const { workspace, bin } = await started();
    await configure(workspace, {
      command: ["rea-v14-no-such-planner-program"],
    });
    const stopped = must(
      await inClaude(bin, () =>
        service.invent({
          workspace,
          name: "wc",
          goal: "count words",
          runner: "node",
        }),
      ),
    );
    expect(stopped.phase).not.toBe("complete");
    const entry = (stopped.planned ?? [])[0];
    expect(entry?.not_started).toBe(true);
    expect(entry?.attempts).toBe(0);
    expect(entry?.decided).toBeNull();
    const limitation = (stopped.limitations ?? []).find((text) =>
      text.includes("the planner could not start"),
    );
    expect(limitation).toMatch(
      /^Node 1: the planner could not start \(.+\), so IA stopped; fix it and rerun\.$/u,
    );
    expect(stopped.ready_to_build).toEqual([]);
    expect(stopped.next).toBeDefined();

    await configure(workspace, { preset: "claude" });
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
  }, 300_000);

  it("does not retry a preset planner whose claude exits 1 without an envelope", async () => {
    const { workspace, bin, argvFile } = await started({ crashPlanner: true });
    await configure(workspace, { preset: "claude" });
    const stopped = must(
      await inClaude(bin, () => service.plan({ workspace, apply: true })),
    );
    const planned = stopped.planned ?? [];
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({
      node_id: "1",
      attempts: 0,
      decided: null,
      not_started: true,
    });
    const calls = (await readFile(argvFile, "utf8")).trim().split("\n");
    expect(calls).toHaveLength(1);
    expect(stopped.spend?.usd ?? 0).toBe(0);
  }, 300_000);
});

describe("a planner stopped at the per-run cap", () => {
  it("reports the cap in one short sentence and still counts the spend", async () => {
    const { workspace, bin, argvFile } = await started({ capHitUsd: 0.51 });
    await configure(workspace, { preset: "claude", max_run_usd: 0.5 });
    const stopped = must(
      await inClaude(bin, () => service.plan({ workspace, apply: true })),
    );
    const entry = (stopped.planned ?? [])[0];
    expect(entry?.decided).toBeNull();
    const calls = (await readFile(argvFile, "utf8")).trim().split("\n");
    const texts = [entry?.reason ?? "", ...(stopped.limitations ?? [])];
    const capped = texts.filter((text) => text.includes("per-run cap"));
    expect(capped.length).toBeGreaterThan(0);
    for (const text of capped) {
      expect(text).toContain("planner.max_run_usd");
      expect(text.length).toBeLessThan(600);
      expect(text).not.toContain("total_cost_usd");
    }
    expect(stopped.spend?.runs).toBe(calls.length);
    expect(stopped.spend?.usd).toBeCloseTo(calls.length * 0.51, 6);
    expect(FAKE_PLANNER_COST_USD).not.toBe(0.51);
  }, 300_000);
});

const commitAll = (workspace: string) => {
  git(workspace, "init", "-q");
  git(workspace, "add", "-A");
  git(workspace, "commit", "-q", "-m", "built");
};

describe("changed_since", () => {
  const builtWorkspace = async () => {
    const { workspace, bin } = await started();
    await configure(workspace, { preset: "claude" });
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
    await put(workspace, ".gitignore", "node_modules\n.ia/\n");
    commitAll(workspace);
    return { workspace, bin };
  };

  it("surveys and reverifies only the leaf whose file changed", async () => {
    const { workspace, bin } = await builtWorkspace();

    const quiet = must(
      await service.survey({ workspace, changed_since: "HEAD" }),
    );
    expect(quiet.limitations).toContain("No leaf's files changed since HEAD.");
    expect(quiet.survey ?? []).toEqual([]);
    const quietReverify = must(
      await inClaude(bin, () =>
        service.reverify({ workspace, changed_since: "HEAD" }),
      ),
    );
    expect(quietReverify.limitations).toContain(
      "No leaf's files changed since HEAD.",
    );
    expect(quietReverify.rebuilt ?? []).toEqual([]);

    await appendFile(join(workspace, "src/count-words.mjs"), "// edited\n");
    const surveyed = must(
      await service.survey({ workspace, changed_since: "HEAD" }),
    );
    expect(surveyed.limitations ?? []).not.toContain(
      "No leaf's files changed since HEAD.",
    );
    const ids = (surveyed.survey ?? []).map((row) => row.node_id);
    expect(ids).toEqual(["1.1"]);

    const redone = must(
      await inClaude(bin, () =>
        service.reverify({ workspace, changed_since: "HEAD" }),
      ),
    );
    expect((redone.rebuilt ?? []).map((row) => row.node_id)).toEqual(["1.1"]);
  }, 300_000);
});

// Each file is long enough that the two together do not fit one 120-line leaf.
const padding = "// padding\n".repeat(90);

describe("type-only import cycles", () => {
  it("does not join two files whose only back edge is an import type", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v14-types-");
    await put(
      workspace,
      "src/a.ts",
      padding +
        'import { b } from "./b.js";\nexport type Shape = { n: number };\nexport const a = (): number => b(1);\n',
    );
    await put(
      workspace,
      "src/b.ts",
      padding +
        'import type { Shape } from "./a.js";\nexport const b = (n: number): number => ({ n }) satisfies Shape && n + 1;\n',
    );
    for (const name of ["a", "b"])
      await put(
        workspace,
        `src/${name}.test.ts`,
        `import { ${name} } from "./${name}.js";\n${name}(1);\n`,
      );
    await put(
      workspace,
      ".ia/config.json",
      JSON.stringify({
        test_runner: { command: [process.execPath, "--test"] },
      }),
    );
    const preview = must(
      await service.adopt({
        workspace,
        files: ["src/a.ts", "src/b.ts"],
        apply: false,
      }),
    );
    expect(preview.would_refuse ?? []).toEqual([]);
    const leaves = (preview.proposal ?? []).filter(
      (node) => node.kind === "buildable" && node.files !== undefined,
    );
    const owning = (path: string) =>
      leaves.filter((node) => node.files?.includes(path));
    expect(owning("src/a.ts")).toHaveLength(1);
    expect(owning("src/b.ts")).toHaveLength(1);
    expect(owning("src/a.ts")[0]?.node_id).not.toBe(
      owning("src/b.ts")[0]?.node_id,
    );
  }, 120_000);
});
