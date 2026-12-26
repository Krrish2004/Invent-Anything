import { spawnSync } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  claudePlannerArgs,
  planAnswerFromEnvelope,
  claudePlannerPrompt,
  registerInventionPlannerCommand,
} from "../../../src/cli/inventionPlannerCommand.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const REA_CLI = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/ia.mjs",
);

describe("claudePlannerArgs", () => {
  it("builds the exact read-only, bare, schema-constrained vector", () => {
    expect(
      claudePlannerArgs("sonnet", "PROMPT", '{"type":"object"}', {
        isolation: ["--bare"],
      }),
    ).toEqual([
      "-p",
      "PROMPT",
      "--model",
      "sonnet",
      "--bare",
      "--output-format",
      "json",
      "--json-schema",
      '{"type":"object"}',
      "--permission-mode",
      "default",
      "--tools",
      "Read,Glob,Grep",
    ]);
  });

  it("adds --max-budget-usd after the model only when given", () => {
    const capped = claudePlannerArgs("opus", "p", "{}", { maxBudgetUsd: 0.5 });
    expect(capped.slice(2, 6)).toEqual([
      "--model",
      "opus",
      "--max-budget-usd",
      "0.5",
    ]);
    expect(claudePlannerArgs("opus", "p", "{}")).not.toContain(
      "--max-budget-usd",
    );
  });

  it("allows no writes, no Bash and no permission-skipping flag", () => {
    const args = claudePlannerArgs("opus", "p", "{}");
    expect(args.join(" ")).not.toMatch(/dangerously|bypassPermissions/u);
    expect(args).not.toContain("acceptEdits");
    const tools = args[args.indexOf("--tools") + 1]!.split(",");
    expect(tools).toEqual(["Read", "Glob", "Grep"]);
  });
});

describe("claudePlannerPrompt", () => {
  it("puts the instructions before the brief", () => {
    expect(claudePlannerPrompt("BRIEF")).toBe(
      "You are a planner for IA. Read the brief and answer with JSON only, matching the schema.\n\nBRIEF",
    );
  });
});

const savedPath = process.env.PATH;
// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  if (savedPath === undefined) delete process.env.PATH;
  else process.env.PATH = savedPath;
  process.exitCode = undefined;
});

/** Put a fake `claude` (a node script) alone on PATH. */
const fakeClaude = async (body: string | undefined): Promise<void> => {
  const bin = await createTestTempDirectory("rea-planner-bin-");
  if (body !== undefined) {
    await writeFile(join(bin, "claude"), `#!${process.execPath}\n${body}\n`);
    await chmod(join(bin, "claude"), 0o755);
  }
  process.env.PATH = bin;
};

const run = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-planner", { version: "0", sync: false });
  registerInventionPlannerCommand(cli, pino({ level: "silent" }));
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
  return { exitCode, stdout };
};

const briefFile = async (): Promise<string> => {
  const dir = await createTestTempDirectory("rea-planner-brief-");
  const path = join(dir, "plan.md");
  await writeFile(path, "BRIEF");
  return path;
};

const OUTPUT = { result: "done", structured_output: { ok: true } };
const ECHO = `process.stdout.write(${JSON.stringify(JSON.stringify(OUTPUT))});`;

describe("planAnswerFromEnvelope", () => {
  it("takes structured_output, else result, else the raw text", () => {
    expect(
      planAnswerFromEnvelope(
        JSON.stringify({ result: "r", structured_output: { a: 1 } }),
      ),
    ).toEqual({ answer: '{"a":1}', isError: false });
    expect(planAnswerFromEnvelope(JSON.stringify({ result: "text" }))).toEqual({
      answer: "text",
      isError: false,
    });
    expect(planAnswerFromEnvelope("not json")).toEqual({
      answer: "not json",
      isError: false,
    });
    expect(
      planAnswerFromEnvelope(
        `log line\n${JSON.stringify({ is_error: true, result: "e" })}`,
      ),
    ).toEqual({ answer: "e", isError: true });
  });
});

describe("invention-planner run faults", () => {
  it("records a usage limit and keeps the planner brief intact", async () => {
    const detail = "Claude AI usage limit reached|4102444800";
    const envelope = { is_error: true, result: detail, total_cost_usd: 0 };
    const output = JSON.stringify(JSON.stringify(envelope));
    await fakeClaude(`process.stdout.write(${output}); process.exitCode = 1;`);
    const brief = await briefFile();
    await run(["invention-planner", "claude", brief]);
    expect(process.exitCode).toBe(1);
    const fault = brief.replace(/\.md$/u, ".fault.json");
    expect(JSON.parse(await readFile(fault, "utf8"))).toEqual({
      class: "provider_limit",
      retry_at: "2100-01-01T00:00:00.000Z",
      detail,
    });
    expect(await readFile(brief, "utf8")).toBe("BRIEF");
  });
});

describe("invention-planner claude", () => {
  it("runs claude with the planner argv", async () => {
    // The child writes straight to the inherited stdout, so record its argv in a file.
    const dir = await createTestTempDirectory("rea-planner-out-");
    const record = join(dir, "argv.json");
    await fakeClaude(
      `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n${ECHO}`,
    );
    await run([
      "invention-planner",
      "claude",
      "--model",
      "haiku",
      await briefFile(),
    ]);
    expect(process.exitCode).toBeUndefined();
    const argv = JSON.parse(await readFile(record, "utf8")) as string[];
    expect(argv[0]).toBe("-p");
    expect(argv[1]).toMatch(/^You are a planner for IA\..*\n\nBRIEF$/su);
    expect(argv).toContain("--json-schema");
    // --bare when an API key can authenticate it, else --safe-mode; this environment's key decides.
    const keyed = (process.env.ANTHROPIC_API_KEY ?? "") !== "";
    expect(argv.includes("--bare")).toBe(keyed);
    expect(argv.includes("--safe-mode")).toBe(!keyed);
    expect(argv[argv.indexOf("--model") + 1]).toBe("haiku");
    const schema = JSON.parse(argv[argv.indexOf("--json-schema") + 1]!);
    expect(schema.required).toEqual(["knowledge", "decision"]);
  });

  it("passes --max-budget-usd to claude as a number", async () => {
    const dir = await createTestTempDirectory("rea-planner-cap-");
    const record = join(dir, "argv.json");
    await fakeClaude(
      `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n${ECHO}`,
    );
    await run([
      "invention-planner",
      "claude",
      "--max-budget-usd",
      "0.75",
      await briefFile(),
    ]);
    const argv = JSON.parse(await readFile(record, "utf8")) as string[];
    expect(argv[argv.indexOf("--max-budget-usd") + 1]).toBe("0.75");
  });

  it("prints only the answer, writes it beside the brief and keeps the exit code end to end", async () => {
    // A real envelope carries kilobytes of usage and ids around the answer.
    const big = { ...OUTPUT, usage: { note: "x".repeat(6000) } };
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify(big))});\nprocess.exitCode = 5;`,
    );
    const brief = await briefFile();
    const child = spawnSync(
      process.execPath,
      [REA_CLI, "invention-planner", "claude", brief],
      { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH } },
    );
    expect(child.stdout).toBe(`${JSON.stringify(OUTPUT.structured_output)}\n`);
    expect(
      await readFile(brief.replace(/\.md$/u, ".answer.json"), "utf8"),
    ).toBe(JSON.stringify(OUTPUT.structured_output));
    expect(child.status).toBe(5);
  });

  it("writes the run's cost beside the brief, and none when the output is no envelope", async () => {
    const envelope = {
      ...OUTPUT,
      total_cost_usd: 0.125,
      usage: {
        input_tokens: 3,
        cache_creation_input_tokens: 4,
        cache_read_input_tokens: 5,
        output_tokens: 6,
      },
    };
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify(envelope))});`,
    );
    const brief = await briefFile();
    const fault = brief.replace(/\.md$/u, ".fault.json");
    await writeFile(fault, "old");
    await run(["invention-planner", "claude", brief]);
    const cost = brief.replace(/\.md$/u, ".cost.json");
    await expect(readFile(fault)).rejects.toMatchObject({ code: "ENOENT" });
    expect(JSON.parse(await readFile(cost, "utf8"))).toEqual({
      usd: 0.125,
      runs: 1,
      input_tokens: 12,
      output_tokens: 6,
    });
    await fakeClaude('process.stdout.write("not json");');
    const plain = await briefFile();
    await run(["invention-planner", "claude", plain]);
    await expect(
      readFile(plain.replace(/\.md$/u, ".cost.json"), "utf8"),
    ).rejects.toThrow(/ENOENT/u);
  });
});

describe("invention-planner claude failures", () => {
  it("exits 1 when claude reports an error with exit code 0", async () => {
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify({ is_error: true, result: "rate limited" }))});`,
    );
    await run(["invention-planner", "claude", await briefFile()]);
    expect(process.exitCode).toBe(1);
  });

  it("prints one line for a run stopped at its per-run cap, exits 1 and still writes its cost", async () => {
    const capped = {
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      errors: ["Reached maximum budget ($0.5)"],
      total_cost_usd: 0.51,
      usage: { note: "x".repeat(3000) },
    };
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify(capped))});`,
    );
    const brief = await briefFile();
    const child = spawnSync(
      process.execPath,
      [
        REA_CLI,
        "invention-planner",
        "claude",
        "--max-budget-usd",
        "0.5",
        brief,
      ],
      { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH } },
    );
    expect(child.stdout).toBe(
      "claude stopped at the $0.50 per-run cap before answering; raise planner.max_run_usd to allow more.\n",
    );
    expect(child.status).toBe(1);
    const cost = JSON.parse(
      await readFile(brief.replace(/\.md$/u, ".cost.json"), "utf8"),
    ) as { usd: number };
    expect(cost.usd).toBe(0.51);
  });

  it("keeps claude's exit code", async () => {
    await fakeClaude(`${ECHO}\nprocess.exitCode = 4;`);
    await run(["invention-planner", "claude", await briefFile()]);
    expect(process.exitCode).toBe(4);
  });

  it("fails cleanly when claude cannot be spawned", async () => {
    await fakeClaude(undefined);
    const result = await run([
      "invention-planner",
      "claude",
      await briefFile(),
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toMatch(/ENOENT|claude/u);
  });
});

describe("invention-planner claude model default", () => {
  it("passes --model opus to claude when no --model is given", async () => {
    const dir = await createTestTempDirectory("rea-planner-model-");
    const record = join(dir, "argv.json");
    await fakeClaude(
      `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n${ECHO}`,
    );
    await run(["invention-planner", "claude", await briefFile()]);
    expect(process.exitCode).toBeUndefined();
    const argv = JSON.parse(await readFile(record, "utf8")) as string[];
    expect(argv[argv.indexOf("--model") + 1]).toBe("opus");
  });
});
