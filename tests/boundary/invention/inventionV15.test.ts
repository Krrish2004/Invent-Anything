import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  installFakeClaude,
  withEnv,
  withPath,
  type FakeClaudeOptions,
} from "../../fixtures/inventionV9FakeClaude.js";
import { know, leaf, must, service } from "../../fixtures/inventionHarness.js";
import { git, put, readLedger } from "../../fixtures/inventionV7Harness.js";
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

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

const configured = async (
  options: FakeClaudeOptions,
  builder: Record<string, unknown> = {},
) => {
  const workspace = await createTestTempDirectory("rea-invention-v15-");
  const bin = await createTestTempDirectory("rea-invention-v15-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude" },
      builder: { preset: "claude", ...builder },
      apply: true,
    })) as never,
  );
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

describe("a node test command that scans nothing", () => {
  it("refuses a directory argument, then accepts the retry's file list", async () => {
    const { workspace, bin, argvFile } = await configured({
      nodeDirectoryCommandFor: "Count words",
    });
    const planned = must(
      await inClaude(bin, () => service.plan({ workspace, apply: true })),
    );
    const entry = (planned.planned ?? []).find((e) => e.node_id === "1.1");
    expect(entry?.attempts).toBe(2);
    const prompts = (await argvOf(argvFile))
      .filter(isPlanner)
      .map((argv) => argv[argv.indexOf("-p") + 1] ?? "");
    const retry = prompts.find((p) => p.includes("Attempt 1 refused"));
    expect(retry).toContain("on a directory");
    expect(entry?.decided).not.toBeNull();
    const ledger = await readLedger(workspace);
    expect(ledger.nodes["1.1"].decision.test_command).toEqual([
      "node",
      "--test",
      "src/count-words.test.mjs",
    ]);
  }, 300_000);

  it("refuses the directory command when decided directly", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v15-dec-");
    must(await service.start({ workspace, name: "wc", goal: "count words" }));
    await know(workspace, "1");
    const refused = await service.decide({
      workspace,
      node_id: "1",
      decision: {
        ...leaf([]),
        test_command: ["node", "--test", "test/"],
      },
    });
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).toContain("on a directory");
  }, 120_000);

  it("still loads a stored ledger that holds such a decision", async () => {
    const { workspace, bin } = await configured({});
    must(await inClaude(bin, () => service.plan({ workspace, apply: true })));
    const path = join(workspace, ".ia", "invention.json");
    const ledger = await readLedger(workspace);
    ledger.nodes["1.1"].decision.test_command = ["node", "--test", "test/"];
    await writeFile(path, JSON.stringify(ledger, null, 2));
    must(await service.inspect({ workspace }));
    must(await service.verify({ workspace }));
  }, 300_000);
});

const builtAndCommitted = async (options: FakeClaudeOptions = {}) => {
  const env = await configured(options);
  const done = must(await invent(env.workspace, env.bin));
  expect(done.phase).toBe("complete");
  await put(env.workspace, ".gitignore", "node_modules\n.ia/\n");
  git(env.workspace, "init", "-q");
  git(env.workspace, "add", "-A");
  git(env.workspace, "commit", "-q", "-m", "built");
  return env;
};

describe("a colocated test joins its leaf", () => {
  it("adds a new spec file to the rebuilt leaf's test files", async () => {
    const { workspace, bin } = await builtAndCommitted();
    const before = await readLedger(workspace);
    const recordedBefore = (
      before.nodes["1.1"].build.test_files as { path: string }[]
    ).map((f) => f.path);
    expect(recordedBefore).not.toContain("src/count-words.spec.mjs");

    await put(
      workspace,
      "src/count-words.spec.mjs",
      [
        'import { test } from "node:test";',
        'import assert from "node:assert/strict";',
        'import { name } from "./count-words.mjs";',
        'test("spec", () => assert.equal(typeof name, "string"));',
        "",
      ].join("\n"),
    );
    const redone = must(
      await inClaude(bin, () =>
        service.reverify({ workspace, changed_since: "HEAD" }),
      ),
    );
    expect((redone.rebuilt ?? []).map((row) => row.node_id)).toEqual(["1.1"]);

    const after = await readLedger(workspace);
    const build = after.nodes["1.1"].build as {
      test_files: { path: string }[];
      test_command: string[];
    };
    const recorded = build.test_files.map((f) => f.path);
    expect(recorded).toEqual(
      expect.arrayContaining([
        "src/count-words.test.mjs",
        "src/count-words.spec.mjs",
      ]),
    );
    // A command ending in the old test files is rewritten to end in the new list;
    // one that does not stays as it was. Either way it still names the old tests.
    const tail = build.test_command.slice(-recorded.length);
    if (tail.includes("src/count-words.spec.mjs"))
      expect(tail).toEqual(recorded);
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

describe("a strengthening brief names the test file", () => {
  it("gives the colocated path and says it joins the leaf", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v15-brief-");
    must(await service.start({ workspace, name: "Dispatch", goal: "a pair" }));
    await know(workspace, "1");
    must(
      await service.decide({
        workspace,
        node_id: "1",
        decision: leaf([], { files: ["src/pair.mjs"] }),
      }),
    );
    await put(
      workspace,
      "tools/fake-builder.mjs",
      `import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("src", { recursive: true });
writeFileSync("src/pair.mjs", ${JSON.stringify(pairSource)});
writeFileSync("src/pair.test.mjs", ${JSON.stringify(pairTest)});
`,
    );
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
    expect(surveyed.survey?.[0]?.killed).toBeLessThan(
      surveyed.survey?.[0]?.mutants ?? 0,
    );
    const briefs = (surveyed.briefs ?? []).join("\n");
    expect(briefs).toContain("src/pair.test.mjs");
    expect(briefs).toContain("joins this leaf");
  }, 300_000);
});

describe("passes per builder model", () => {
  it("counts a small-model pass and a small-model fail that the normal model rescues", async () => {
    const { workspace, bin, argvFile } = await configured(
      { failBuilderModel: "haiku", failBuilderModelFor: "Format output" },
      { small_model: "haiku", small_loc: 30 },
    );
    const done = must(await invent(workspace, bin));
    expect(done.phase).toBe("complete");

    const builders = (await argvOf(argvFile)).filter((a) => !isPlanner(a));
    const modelOf = (argv: string[]) => argv[argv.indexOf("--model") + 1];
    const haikuRuns = builders.filter((a) => modelOf(a) === "haiku").length;
    expect(haikuRuns).toBe(2);
    const normalRuns = builders.length - haikuRuns;
    expect(normalRuns).toBe(1);

    const history = JSON.parse(
      await readFile(join(workspace, ".ia", "costs.json"), "utf8"),
    ) as {
      builder_by_model?: Record<
        string,
        { usd: number; runs: number; passed: number }
      >;
    };
    const byModel = history.builder_by_model ?? {};
    expect(byModel.haiku).toMatchObject({ runs: 2, passed: 1 });
    const normal = Object.entries(byModel).filter(([m]) => m !== "haiku");
    expect(normal).toHaveLength(1);
    expect(normal[0]?.[1]).toMatchObject({ runs: 1, passed: 1 });

    expect(done.small_model_passes).toEqual({
      model: "haiku",
      passed: 1,
      runs: 2,
    });
  }, 300_000);
});
