import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { plannedPair } from "../../fixtures/inventionV7Builder.js";
import { must, service } from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** A fake `claude`: records argv, reads the brief out of the -p prompt and writes the planned file and a node:test test. */
const fakeClaudeSource = (argvFile: string) =>
  [
    "#!/usr/bin/env node",
    'import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";',
    'import { dirname } from "node:path";',
    `appendFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
    'const prompt = process.argv[process.argv.indexOf("-p") + 1];',
    "const title = /^# Node [\\d.]+: (.+)$/mu.exec(prompt)?.[1]?.trim();",
    "const planned = /Planned files: (\\S+)/u.exec(prompt)?.[1];",
    'if (title === undefined || planned === undefined) { console.error("no brief"); process.exit(2); }',
    'const test = planned.replace(/\\.mjs$/u, ".test.mjs");',
    'const stem = planned.split("/").pop().replace(/\\.mjs$/u, "");',
    "mkdirSync(dirname(planned), { recursive: true });",
    'writeFileSync(planned, "export const name = " + JSON.stringify(title) + ";\\n");',
    "writeFileSync(test, [",
    "  'import { test } from \"node:test\";',",
    "  'import assert from \"node:assert/strict\";',",
    "  'import { name } from \"./' + stem + '.mjs\";',",
    '  \'test("name", () => assert.equal(name, \' + JSON.stringify(title) + "));",',
    '].join("\\n") + "\\n");',
    'console.log("fake claude built " + title);',
    "",
  ].join("\n");

/** Run a task with `bin` first on PATH, restoring PATH afterwards. */
const withPath = async <T>(bin: string, task: () => Promise<T>): Promise<T> => {
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved ?? ""}`;
  try {
    return await task();
  } finally {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  }
};

describe("dispatch with the claude builder preset and a fake claude", () => {
  it("builds both leaves, logs each attempt and never skips permissions", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v8-");
    const bin = await createTestTempDirectory("rea-invention-v8-bin-");
    const argvFile = join(bin, "argv.jsonl");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "claude"), fakeClaudeSource(argvFile));
    await chmod(join(bin, "claude"), 0o755);
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        builder: { preset: "claude", model: "sonnet" },
        apply: true,
      })) as never,
    );

    const done = must(
      await withPath(bin, () => service.dispatch({ workspace, apply: true })),
    );
    expect(done.dispatched?.map((d) => d.passed)).toEqual([true, true]);
    expect(done.phase).toBe("complete");
    for (const row of done.dispatched ?? []) {
      const log = join(
        workspace,
        ".ia",
        "builds",
        row.node_id,
        "attempt-1.log",
      );
      expect(existsSync(log)).toBe(true);
      expect(await readFile(log, "utf8")).toContain("fake claude built");
      expect(row.log).toBeDefined();
      expect(row.log!.endsWith(`${row.node_id}/attempt-1.log`)).toBe(true);
    }

    const calls = (await readFile(argvFile, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as string[]);
    expect(calls).toHaveLength(2);
    for (const argv of calls) {
      expect(argv).toContain("-p");
      expect(argv[argv.indexOf("--model") + 1]).toBe("sonnet");
      expect(argv[argv.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
      const joined = argv.join(" ");
      expect(joined).not.toContain("--dangerously-skip-permissions");
      expect(joined).not.toContain("bypassPermissions");
    }
  }, 120_000);
});

describe("the survey journal and resume", () => {
  it("journals each node, resumes a surveyed one and refuses unisolated concurrency", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v8-");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    must(
      (await service.configure({
        workspace,
        test_runner: { command: [process.execPath, "--test"] },
        builder: { command: ["node", "tools/fake-builder.mjs"], attempts: 2 },
        apply: true,
      })) as never,
    );
    must(await service.dispatch({ workspace, apply: true }));
    const journal = join(workspace, ".ia", "survey.jsonl");
    const rowsOf = async () =>
      (await readFile(journal, "utf8")).trim().split("\n").filter(Boolean);

    const first = must(await service.survey({ workspace, node_ids: ["1.1"] }));
    expect(first.survey?.map((s) => s.node_id)).toEqual(["1.1"]);
    expect(await rowsOf()).toHaveLength(1);

    const resumed = must(
      await service.survey({
        workspace,
        node_ids: ["1.1", "1.2"],
        resume: true,
      }),
    );
    expect(resumed.survey?.map((s) => s.node_id)).toEqual(["1.1", "1.2"]);
    expect(resumed.limitations?.join(" ")).toMatch(/1 node\(s\) were resumed/u);
    const rows = await rowsOf();
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.includes('"1.1"'))).toHaveLength(1);

    const refused = await service.survey({ workspace, concurrency: 2 });
    expect(refused.ok).toBe(false);
    expect(
      (
        (refused as { error?: unknown }).error as {
          issues?: { path?: string[] }[];
        }
      ).issues?.[0]?.path,
    ).toEqual(["concurrency"]);
    expect(await rowsOf()).toHaveLength(2);
  }, 120_000);
});
