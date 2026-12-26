import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionInventCommand } from "../../../src/cli/inventionInventCommand.js";
import * as composition from "../../../src/composition/invention.js";
import type { InventInput } from "../../../src/domain/invention/inventionInventRequests.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const FACT = {
  knowledge: {
    what_it_is: "A word counter.",
    what_it_does: "Counts words.",
    sources: [{ basis: "derived", reference: "the goal" }],
  },
  decision: {
    kind: "atomic_fact",
    statement: "Counting words needs nothing built for this test.",
    sources: [{ basis: "observed", reference: "the goal" }],
  },
};

/**
 * A workspace whose config names a planner command: a node script printing `answer`, or failing.
 * It has no project file, so no test runner is detected in it.
 */
const plannerWorkspace = async (
  answer: unknown,
  sequence?: readonly unknown[],
): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invent-cli-");
  const planner = join(workspace, "planner.cjs");
  const script =
    sequence !== undefined
      ? `const fs = require("node:fs");
const counter = ${JSON.stringify(join(workspace, "calls"))};
const calls = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;
fs.writeFileSync(counter, String(calls + 1));
const answers = ${JSON.stringify(sequence)};
process.stdout.write(JSON.stringify(answers[Math.min(calls, answers.length - 1)]));`
      : answer === null
        ? "process.exitCode = 1;"
        : `process.stdout.write(${JSON.stringify(JSON.stringify(answer))});`;
  await writeFile(planner, script);
  await mkdir(join(workspace, ".ia"));
  await writeFile(
    join(workspace, ".ia", "config.json"),
    JSON.stringify({
      planner: {
        command: [process.execPath, planner],
        timeout_ms: 30_000,
        attempts: 1,
      },
    }),
  );
  return workspace;
};

/** The same workspace with a package.json whose test script is detected as the runner. */
const workspaceWith = async (
  answer: unknown,
  sequence?: readonly unknown[],
): Promise<string> => {
  const workspace = await plannerWorkspace(answer, sequence);
  await writeFile(
    join(workspace, "package.json"),
    JSON.stringify({ name: "wc", scripts: { test: "node --test" } }),
  );
  return workspace;
};

const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-invent", { version: "0", sync: false });
  registerInventionInventCommand(cli, pino({ level: "silent" }));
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

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("ia invent", () => {
  it("binds --wait-limit and the two model flags as domain request fields", async () => {
    const invent = vi.fn(async (_input: InventInput) => ({
      ok: true as const,
      value: {},
    }));
    vi.spyOn(composition, "createInventionService").mockReturnValue({
      invent,
    } as unknown as ReturnType<typeof composition.createInventionService>);
    const workspace = await createTestTempDirectory("rea-invent-options-");
    const args = [
      "invent",
      "wc",
      "--goal",
      "Count words.",
      "--workspace",
      workspace,
    ];
    const valid = await serve([
      ...args,
      "--wait-limit",
      "5",
      "--planner-model",
      "opus",
      "--builder-model",
      "sonnet",
    ]);
    expect(valid.exitCode, JSON.stringify(valid.json)).toBe(0);
    expect(invent.mock.calls[0]?.[0]).toMatchObject({
      wait_limit_minutes: 5,
      planner_model: "opus",
      builder_model: "sonnet",
    });
    const invalid = await serve([...args, "--wait-limit", "0"]);
    expect(invalid.exitCode).not.toBe(0);
    expect(invent).toHaveBeenCalledTimes(1);
  });

  it("plans a name into a complete, verified invention and exits zero", async () => {
    const workspace = await workspaceWith(FACT);
    const result = await serve([
      "invent",
      "wc",
      "--goal",
      "Count words.",
      "--workspace",
      workspace,
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.json).toMatchObject({
      phase: "complete",
      verification: { ok: true },
      limitations: [],
      planned: [{ node_id: "1", decided: "atomic_fact" }],
    });
  }, 60_000);

  it("exits one with the limitation and writes progress lines when the planner fails", async () => {
    const workspace = await workspaceWith(null);
    const lines: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    const result = await serve([
      "invent",
      "wc",
      "--goal",
      "Count words.",
      "--workspace",
      workspace,
      "--rounds",
      "2",
      "--progress",
    ]);
    expect(result.exitCode).toBe(1);
    expect(String((result.json.limitations as string[])[0])).toMatch(
      /no progress/u,
    );
    const events = lines
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { operation: string; event: string });
    expect(
      events.some((e) => e.operation === "invent" && e.event === "round"),
    ).toBe(true);
  }, 60_000);

  const splitInto = (first: string, second: string) => ({
    knowledge: FACT.knowledge,
    decision: {
      kind: "split",
      glue: "The two parts are used together.",
      children: [
        { title: first, goal: `Do the ${first} part.` },
        { title: second, goal: `Do the ${second} part.` },
      ],
    },
  });

  it("exits one when exactly one limitation remains after the rounds run out", async () => {
    const workspace = await workspaceWith(null, [
      splitInto("Count", "Report"),
      FACT,
      splitInto("Tokenise", "Tally"),
    ]);
    const result = await serve([
      "invent",
      "wc",
      "--goal",
      "Count words.",
      "--workspace",
      workspace,
      "--rounds",
      "1",
      "--max-nodes",
      "3",
    ]);
    expect(result.json.limitations).toHaveLength(1);
    expect(result.json.verification).not.toMatchObject({ ok: false });
    expect(result.exitCode).toBe(1);
  }, 60_000);
});

describe("ia invent option limits", () => {
  it("accepts a goal of 4000 characters and refuses one of 4001", async () => {
    const workspace = await workspaceWith(FACT);
    const run = (goal: string) =>
      serve(["invent", "wc", "--goal", goal, "--workspace", workspace]);
    const accepted = await run("g".repeat(4000));
    expect(accepted.exitCode).toBe(0);
    expect(accepted.json).toMatchObject({ phase: "complete" });
    const refused = await run("g".repeat(4001));
    expect(refused.exitCode).toBe(1);
    expect(refused.json).toMatchObject({ code: "VALIDATION_ERROR" });
  }, 60_000);

  it("accepts a one-character goal and refuses an empty one", async () => {
    const workspace = await workspaceWith(FACT);
    const run = (goal: string) =>
      serve(["invent", "wc", "--goal", goal, "--workspace", workspace]);
    const one = await run("g");
    expect(one.exitCode).toBe(0);
    expect(one.json).toMatchObject({ phase: "complete" });
    const empty = await run("");
    expect(empty.exitCode).toBe(1);
    expect(empty.json).toMatchObject({ code: "VALIDATION_ERROR" });
  }, 60_000);

  it("accepts a one-character builder model and refuses an empty one", async () => {
    const workspace = await workspaceWith(FACT);
    const run = (model: string) =>
      serve([
        "invent",
        "wc",
        "--goal",
        "Count words.",
        "--workspace",
        workspace,
        "--builder-model",
        model,
      ]);
    const one = await run("m");
    expect(one.exitCode).toBe(0);
    expect(one.json).toMatchObject({ phase: "complete" });
    const empty = await run("");
    expect(empty.exitCode).toBe(1);
    expect(empty.json).toMatchObject({ code: "VALIDATION_ERROR" });
  }, 60_000);

  it("accepts a decimal --max-usd and refuses a non-number", async () => {
    const workspace = await workspaceWith(FACT);
    const run = (maxUsd: string) =>
      serve([
        "invent",
        "wc",
        "--goal",
        "Count words.",
        "--workspace",
        workspace,
        "--runner",
        "node",
        "--max-usd",
        maxUsd,
      ]);
    const accepted = await run("0.5");
    expect(accepted.exitCode).toBe(0);
    expect(accepted.json).toMatchObject({ phase: "complete" });
    const refused = await run("abc");
    expect(refused.exitCode).toBe(1);
    expect(refused.json).toMatchObject({ code: "VALIDATION_ERROR" });
  }, 60_000);

  it("accepts a 64-character builder model and refuses 65", async () => {
    const workspace = await workspaceWith(FACT);
    const run = (model: string) =>
      serve([
        "invent",
        "wc",
        "--goal",
        "Count words.",
        "--workspace",
        workspace,
        "--builder-model",
        model,
      ]);
    const longest = await run("m".repeat(64));
    expect(longest.exitCode).toBe(0);
    expect(longest.json).toMatchObject({ phase: "complete" });
    const tooLong = await run("m".repeat(65));
    expect(tooLong.exitCode).toBe(1);
    expect(tooLong.json).toMatchObject({ code: "VALIDATION_ERROR" });
  }, 60_000);
});

const hasMake =
  spawnSync("make", ["--version"], { stdio: "ignore" }).status === 0;

const KERNEL_FILES = [
  "Makefile",
  "arch/boot.S",
  "arch/linker.ld",
  "arch/io.h",
  "arch/qemu_exit.h",
  "tests/check.h",
  ".gitignore",
];

describe.skipIf(!hasMake)(
  "ia invent --runner kernel (skipped without make on PATH)",
  () => {
    it("scaffolds a kernel workspace, detects make test and completes", async () => {
      const workspace = await plannerWorkspace(FACT);
      const result = await serve([
        "invent",
        "tiny",
        "--goal",
        "Boot and print one line.",
        "--workspace",
        workspace,
        "--runner",
        "kernel",
      ]);
      expect(result.exitCode).toBe(0);
      // With no sources and no tests yet, the whole suite (make test) needs make only.
      expect(result.json).toMatchObject({
        phase: "complete",
        whole_suite: { passed: true },
      });
      const missing = KERNEL_FILES.filter(
        (path) => !existsSync(join(workspace, path)),
      );
      expect(missing).toEqual([]);
      const config = JSON.parse(
        await readFile(join(workspace, ".ia", "config.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(config).toMatchObject({
        test_runner: { command: ["make", "test"] },
        builder: { preset: "claude", model: "sonnet" },
      });
    }, 60_000);
  },
);
