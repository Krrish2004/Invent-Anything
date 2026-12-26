import { bareFlags } from "../../../src/cli/inventionClaudeIsolation.js";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { testFirstSection } from "../../../src/application/invention/InventionDispatchBrief.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  registerInventionBuilderCommand,
  claudeBuilderArgs,
  claudeBuilderPrompt,
} from "../../../src/cli/inventionBuilderCommand.js";

describe("bareFlags", () => {
  it("isolates with --bare when an API key can authenticate it, else with --safe-mode", () => {
    expect(bareFlags({ ANTHROPIC_API_KEY: "k" })).toEqual(["--bare"]);
    expect(bareFlags({})).toEqual(["--safe-mode"]);
    expect(bareFlags({ ANTHROPIC_API_KEY: "" })).toEqual(["--safe-mode"]);
  });
});

describe("claudeBuilderArgs", () => {
  it("builds the exact argument vector", () => {
    expect(claudeBuilderArgs("sonnet", "PROMPT", ["--bare"])).toEqual([
      "-p",
      "PROMPT",
      "--model",
      "sonnet",
      "--bare",
      "--output-format",
      "json",
      "--permission-mode",
      "acceptEdits",
      "--tools",
      "Read,Write,Edit,Glob,Grep,Bash",
      "--allowedTools",
      "Read,Write,Edit,Glob,Grep,Bash(npm test:*),Bash(npx vitest:*),Bash(node --test:*),Bash(python -m pytest:*),Bash(python3 -m pytest:*),Bash(go test:*),Bash(cargo test:*),Bash(make test:*),Bash(make boot:*)",
    ]);
  });

  it("adds --max-budget-usd after the model only when given", () => {
    const capped = claudeBuilderArgs("opus", "p", [], 2);
    expect(capped.slice(2, 6)).toEqual([
      "--model",
      "opus",
      "--max-budget-usd",
      "2",
    ]);
    expect(claudeBuilderArgs("opus", "p")).not.toContain("--max-budget-usd");
  });

  it("never skips permissions or allows a bare Bash", () => {
    const args = claudeBuilderArgs("opus", "p").join(" ");
    expect(args).not.toMatch(/dangerously|bypassPermissions/u);
    expect(claudeBuilderArgs("opus", "p")).not.toContain("--bare");
    expect(claudeBuilderArgs("opus", "p", ["--bare"])).toContain("--bare");
    const allowed = claudeBuilderArgs("opus", "p").at(-1)!.split(",");
    expect(allowed).not.toContain("Bash");
    for (const tool of allowed.filter((t) => t.startsWith("Bash")))
      expect(tool).toMatch(/^Bash\(.+:\*\)$|^Bash\(node --test:\*\)$/u);
  });
});

describe("claudeBuilderPrompt", () => {
  it("puts the instructions before the brief", () => {
    const prompt = claudeBuilderPrompt("BRIEF TEXT");
    expect(prompt).toMatch(/^You are a builder for IA\. Implement exactly/u);
    expect(prompt).toContain("Touch no other files.\n\nBRIEF TEXT");
  });
});

describe("testFirstSection", () => {
  it("names the colocated test of the first planned file only", () => {
    expect(testFirstSection(["src/a.ts", "src/b.ts"])).toBe(
      "## Write the tests first\n\nWrite src/a.test.ts first, from the interface and test plan above. It must fail before the implementation exists.",
    );
    expect(testFirstSection([])).toContain("a colocated test file first");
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

/** Put a fake `claude` (a node script with the given body) alone on PATH. */
const fakeClaude = async (body: string | undefined): Promise<string> => {
  const bin = await createTestTempDirectory("rea-builder-bin-");
  if (body !== undefined) {
    await writeFile(join(bin, "claude"), `#!${process.execPath}\n${body}\n`);
    await chmod(join(bin, "claude"), 0o755);
  }
  process.env.PATH = bin;
  return bin;
};

const run = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-builder", { version: "0", sync: false });
  registerInventionBuilderCommand(cli, pino({ level: "silent" }));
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

const briefFile = async (name: string): Promise<string> => {
  const dir = await createTestTempDirectory("rea-builder-brief-");
  const path = join(dir, name);
  await writeFile(path, "BRIEF");
  return path;
};

describe("invention-builder run faults", () => {
  it("records the provider reset time alongside the cost on exit 1", async () => {
    const detail = "Claude AI usage limit reached|4102444800";
    const envelope = { is_error: true, result: detail, total_cost_usd: 0 };
    const output = JSON.stringify(JSON.stringify(envelope));
    await fakeClaude(`process.stdout.write(${output}); process.exitCode = 1;`);
    const brief = await briefFile("notes.txt");
    await run(["invention-builder", "claude", brief]);
    expect(process.exitCode).toBe(1);
    expect(await readFile(brief, "utf8")).toBe("BRIEF");
    const fault = await readFile(`${brief}.fault.json`, "utf8");
    expect(JSON.parse(fault)).toEqual({
      class: "provider_limit",
      retry_at: "2100-01-01T00:00:00.000Z",
      detail,
    });
    expect(await readFile(`${brief}.cost.json`, "utf8")).toContain('"usd":0');
  });
});

describe("invention-builder claude", () => {
  it("passes claude's exit code through and prints it in the status", async () => {
    await fakeClaude("process.exit(3);");
    const result = await run([
      "invention-builder",
      "claude",
      await briefFile("brief.md"),
    ]);
    expect(process.exitCode).toBe(3);
    expect(JSON.parse(result.stdout)).toEqual({
      preset: "claude",
      exit_code: 3,
    });
  });

  it("passes --max-budget-usd to claude and fails the run that hits the cap", async () => {
    const dir = await createTestTempDirectory("rea-builder-cap-");
    const record = join(dir, "argv.json");
    const capped = JSON.stringify({ is_error: true, result: "budget" });
    await fakeClaude(
      `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\nprocess.stdout.write(${JSON.stringify(capped)});`,
    );
    const result = await run([
      "invention-builder",
      "claude",
      "--max-budget-usd",
      "1.5",
      await briefFile("brief.md"),
    ]);
    const argv = JSON.parse(await readFile(record, "utf8")) as string[];
    expect(argv[argv.indexOf("--max-budget-usd") + 1]).toBe("1.5");
    expect(JSON.parse(result.stdout)).toMatchObject({ exit_code: 1 });
    expect(process.exitCode).toBe(1);
  });

  it("leaves the exit code alone when claude succeeds", async () => {
    await fakeClaude("process.exit(0);");
    const result = await run([
      "invention-builder",
      "claude",
      await briefFile("brief.md"),
    ]);
    expect(process.exitCode).toBeUndefined();
    expect(JSON.parse(result.stdout)).toEqual({
      preset: "claude",
      exit_code: 0,
    });
  });

  it("reports 128 when claude is killed by a signal", async () => {
    await fakeClaude('process.kill(process.pid, "SIGKILL");');
    const result = await run([
      "invention-builder",
      "claude",
      await briefFile("brief.md"),
    ]);
    expect(JSON.parse(result.stdout)).toEqual({
      preset: "claude",
      exit_code: 128,
    });
    expect(process.exitCode).toBe(128);
  });

  it("fails cleanly when claude cannot be spawned", async () => {
    await fakeClaude(undefined);
    const result = await run([
      "invention-builder",
      "claude",
      await briefFile("brief.md"),
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toMatch(/ENOENT|claude/u);
  });

  it("accepts a one-character brief path", async () => {
    await fakeClaude("process.exit(0);");
    const result = await run(["invention-builder", "claude", "b"]);
    expect(result.stdout).not.toMatch(/at least|too_small|min/iu);
  });

  it("logs the envelope's result and writes the run's cost beside the brief", async () => {
    const envelope = {
      result: "built it",
      total_cost_usd: 0.5,
      usage: { input_tokens: 2, cache_read_input_tokens: 8, output_tokens: 4 },
    };
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify(envelope))});`,
    );
    const brief = await briefFile("brief.md");
    const fault = brief.replace(/\.md$/u, ".fault.json");
    await writeFile(fault, "old");
    const written: string[] = [];
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((text) => (written.push(String(text)), true));
    try {
      await run(["invention-builder", "claude", brief]);
    } finally {
      spy.mockRestore();
    }
    expect(written.join("")).toContain("built it\n");
    await expect(readFile(fault)).rejects.toMatchObject({ code: "ENOENT" });
    expect(written.join("")).not.toContain("total_cost_usd");
    expect(
      JSON.parse(await readFile(brief.replace(/\.md$/u, ".cost.json"), "utf8")),
    ).toEqual({ usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 4 });
    expect(process.exitCode).toBeUndefined();
  });

  it("prints non-envelope output raw, writes no cost, and exits 1 on is_error with exit 0", async () => {
    await fakeClaude('process.stdout.write("plain text");');
    const plain = await briefFile("brief.md");
    const written: string[] = [];
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((text) => (written.push(String(text)), true));
    try {
      await run(["invention-builder", "claude", plain]);
    } finally {
      spy.mockRestore();
    }
    expect(written.join("")).toContain("plain text");
    await expect(
      readFile(plain.replace(/\.md$/u, ".cost.json"), "utf8"),
    ).rejects.toThrow(/ENOENT/u);
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify({ is_error: true, result: "limit" }))});`,
    );
    const result = await run([
      "invention-builder",
      "claude",
      await briefFile("brief.md"),
    ]);
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(result.stdout).exit_code).toBe(1);
  });
});

describe("invention-builder claude model default", () => {
  it("passes --model sonnet to claude when no --model is given", async () => {
    const dir = await createTestTempDirectory("rea-builder-model-");
    const record = join(dir, "argv.json");
    await fakeClaude(
      `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));`,
    );
    await run(["invention-builder", "claude", await briefFile("brief.md")]);
    expect(process.exitCode).toBeUndefined();
    const argv = JSON.parse(await readFile(record, "utf8")) as string[];
    expect(argv[argv.indexOf("--model") + 1]).toBe("sonnet");
  });
});

describe("invention-builder claude at its per-run cap", () => {
  it("logs one line for a run stopped at its per-run cap and still writes its cost", async () => {
    const capped = {
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      errors: ["Reached maximum budget ($1.5)"],
      total_cost_usd: 1.52,
    };
    await fakeClaude(
      `process.stdout.write(${JSON.stringify(JSON.stringify(capped))});`,
    );
    const brief = await briefFile("brief.md");
    const written: string[] = [];
    const spy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((text) => (written.push(String(text)), true));
    try {
      await run([
        "invention-builder",
        "claude",
        "--max-budget-usd",
        "1.5",
        brief,
      ]);
    } finally {
      spy.mockRestore();
    }
    expect(written.join("")).toContain(
      "claude stopped at the $1.50 per-run cap before answering; raise builder.max_run_usd to allow more.\n",
    );
    expect(written.join("")).not.toContain("error_max_budget_usd");
    expect(process.exitCode).toBe(1);
    const cost = JSON.parse(
      await readFile(brief.replace(/\.md$/u, ".cost.json"), "utf8"),
    ) as { usd: number };
    expect(cost.usd).toBe(1.52);
  });
});
