import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  installFakeClaude,
  withEnv,
  withPath,
} from "../../fixtures/inventionV9FakeClaude.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { must, service } from "../../fixtures/inventionHarness.js";

describe("invent from a name with a fake claude planner and builder", () => {
  it("plans, builds both leaves and verifies, with builder briefs that say IA submits", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v9-");
    const bin = await createTestTempDirectory("rea-invention-v9-bin-");
    const argvFile = join(bin, "argv.jsonl");
    await installFakeClaude(bin, argvFile);
    // A project whose test script IA's runner detection finds, as in a real repo.
    await writeFile(
      join(workspace, "package.json"),
      JSON.stringify({ name: "wc", scripts: { test: "node --test" } }),
    );
    const done = await withEnv("ANTHROPIC_API_KEY", undefined, () =>
      withPath(bin, async () =>
        must(
          await service.invent({
            workspace,
            name: "wc",
            goal: "count lines, words and bytes",
          }),
        ),
      ),
    );
    expect(done.phase).toBe("complete");
    expect(done.verification?.ok).toBe(true);
    // v17: the second leaf depends on the first and the root split has no end-to-end test.
    expect(done.limitations ?? []).toEqual([
      expect.stringContaining(
        'Split 1 ("wc") runs Format output on top of Count words, but nothing tests the two together',
      ),
    ]);
    expect(done.dispatched?.map((d) => d.passed)).toEqual([true, true]);
    for (const file of ["count-words", "format-output"]) {
      expect(existsSync(join(workspace, "src", `${file}.mjs`))).toBe(true);
      expect(existsSync(join(workspace, "src", `${file}.test.mjs`))).toBe(true);
    }
    const calls = (await readFile(argvFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    const builders = calls.filter((argv) => !argv.includes("--json-schema"));
    expect(builders).toHaveLength(2);
    for (const argv of builders) {
      const prompt = argv[argv.indexOf("-p") + 1]!;
      expect(prompt).toContain("IA builds and submits this node for you");
      expect(prompt).not.toContain("submit_invention_build");
    }
  }, 300_000);
});

describe("plan then dispatch with the fake claude as planner and builder", () => {
  it("builds the planned leaves with briefs that say IA submits", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v9-");
    const bin = await createTestTempDirectory("rea-invention-v9-bin-");
    const argvFile = join(bin, "argv.jsonl");
    await installFakeClaude(bin, argvFile);
    must(await service.start({ workspace, name: "wc", goal: "count words" }));
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        planner: { preset: "claude" },
        builder: { preset: "claude" },
        apply: true,
      })) as never,
    );
    const done = await withEnv("ANTHROPIC_API_KEY", undefined, () =>
      withPath(bin, async () => {
        must(await service.plan({ workspace, apply: true }));
        return must(await service.dispatch({ workspace, apply: true }));
      }),
    );
    expect(done.phase).toBe("complete");
    expect(done.dispatched?.map((d) => d.passed)).toEqual([true, true]);
    for (const file of ["count-words", "format-output"]) {
      expect(existsSync(join(workspace, "src", `${file}.mjs`))).toBe(true);
      expect(existsSync(join(workspace, "src", `${file}.test.mjs`))).toBe(true);
    }
    const verified = must(await service.verify({ workspace }));
    expect(verified.verification?.ok).toBe(true);
    const calls = (await readFile(argvFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    const builders = calls.filter((argv) => !argv.includes("--json-schema"));
    expect(builders).toHaveLength(2);
    for (const argv of builders) {
      const prompt = argv[argv.indexOf("-p") + 1]!;
      expect(prompt).toContain("IA builds and submits this node for you");
      expect(prompt).not.toContain("submit_invention_build");
    }
  }, 300_000);
});
