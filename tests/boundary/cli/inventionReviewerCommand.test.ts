import { existsSync } from "node:fs";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  claudeReviewerArgs,
  claudeReviewerPrompt,
  registerInventionReviewerCommand,
  reviewerAnswerFromEnvelope,
  reviewerSchemaFor,
} from "../../../src/cli/inventionReviewerCommand.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const ANSWER = { findings: [] };
const ANSWER_JSON = '{"findings":[]}';
const OUTPUT = { result: "done", structured_output: ANSWER };
const CAP_LINE =
  "claude stopped at the $0.50 per-run cap before answering; raise reviewer.max_run_usd to allow more.";

describe("claudeReviewerArgs", () => {
  it("builds the exact read-only, bare, schema-constrained vector", () => {
    expect(
      claudeReviewerArgs("opus", "PROMPT", '{"type":"object"}', {
        isolation: ["--bare"],
      }),
    ).toEqual([
      "-p",
      "PROMPT",
      "--model",
      "opus",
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
    const extra = { maxBudgetUsd: 0.5 };
    const capped = claudeReviewerArgs("opus", "p", "{}", extra);
    expect(capped.slice(2, 6)).toEqual([
      "--model",
      "opus",
      "--max-budget-usd",
      "0.5",
    ]);
    expect(claudeReviewerArgs("opus", "p", "{}")).not.toContain(
      "--max-budget-usd",
    );
    expect(
      claudeReviewerArgs("opus", "p", "{}", { maxBudgetUsd: undefined }),
    ).not.toContain("--max-budget-usd");
  });

  it("allows no writes, no Bash and no permission-skipping flag", () => {
    const args = claudeReviewerArgs("opus", "p", "{}", {
      isolation: ["--bare"],
      maxBudgetUsd: 1,
    });
    expect(args.join(" ")).not.toMatch(/dangerously|bypassPermissions/u);
    expect(args).not.toContain("acceptEdits");
    expect(args).not.toContain("--allowedTools");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("default");
    const tools = args[args.indexOf("--tools") + 1]!.split(",");
    expect(tools).toEqual(["Read", "Glob", "Grep"]);
  });
});

describe("claudeReviewerPrompt", () => {
  it("puts the read-only instructions before the brief", () => {
    expect(claudeReviewerPrompt("BRIEF")).toBe(
      "You are a reviewer for IA. You may only read: use Read, Glob and Grep on the files the brief names. Answer with JSON only, matching the schema.\n\nBRIEF",
    );
  });
});

describe("reviewerSchemaFor", () => {
  const parsed = (answer: "review" | "completeness") =>
    JSON.parse(reviewerSchemaFor(answer)) as {
      type: string;
      required: string[];
      properties: Record<string, unknown>;
    };

  it("gives the review schema, which requires findings", () => {
    const schema = parsed("review");
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["findings"]);
    expect(Object.keys(schema.properties)).toEqual(["findings"]);
  });

  it("gives the completeness schema, which requires requirements", () => {
    const schema = parsed("completeness");
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["requirements"]);
    expect(Object.keys(schema.properties)).toEqual(["requirements"]);
  });
});

describe("reviewerAnswerFromEnvelope", () => {
  const from = (envelope: unknown, capUsd?: number) =>
    reviewerAnswerFromEnvelope(JSON.stringify(envelope), capUsd);
  const capped = {
    type: "result",
    subtype: "error_max_budget_usd",
    is_error: true,
    errors: ["Reached maximum budget ($0.5)"],
  };

  it("takes structured_output as compact JSON, also beside a result", () => {
    expect(from(OUTPUT)).toEqual({ answer: ANSWER_JSON, isError: false });
    expect(from({ is_error: true, structured_output: ANSWER })).toEqual({
      answer: ANSWER_JSON,
      isError: true,
    });
  });

  it("takes the result text when there is no structured_output", () => {
    expect(from({ result: "plain text" })).toEqual({
      answer: "plain text",
      isError: false,
    });
    expect(from({ result: "plain", structured_output: null })).toEqual({
      answer: "plain",
      isError: false,
    });
    expect(
      reviewerAnswerFromEnvelope(
        `log line\n${JSON.stringify({ is_error: true, result: "e" })}`,
      ),
    ).toEqual({ answer: "e", isError: true });
  });

  it("gives the trimmed raw text when the output is no envelope", () => {
    expect(reviewerAnswerFromEnvelope(" not json\n")).toEqual({
      answer: "not json",
      isError: false,
    });
    expect(reviewerAnswerFromEnvelope("[1,2]")).toEqual({
      answer: "[1,2]",
      isError: false,
    });
    expect(reviewerAnswerFromEnvelope("")).toEqual({
      answer: "",
      isError: false,
    });
  });

  it("names reviewer.max_run_usd in the one line of a run stopped at its cap", () => {
    expect(from(capped, 0.5)).toEqual({ answer: CAP_LINE, isError: true });
    // With no cap on the command line the amount comes from claude's own error.
    expect(from(capped).answer).toBe(CAP_LINE);
    expect(from({ ...capped, errors: [] }).answer).toBe(
      "claude stopped at the per-run cap before answering; raise reviewer.max_run_usd to allow more.",
    );
    expect(from(capped, 2).answer).not.toContain("planner");
  });

  it("gives one line for any other error that carries no answer", () => {
    const failed = { is_error: true, subtype: "error_during_execution" };
    expect(from({ ...failed, errors: ["boom"] })).toEqual({
      answer: "claude reported an error: boom",
      isError: true,
    });
    expect(from(failed).answer).toBe(
      "claude reported an error: error_during_execution",
    );
  });
});

const savedPath = process.env.PATH;
// cli-boundary files share a worker: an earlier file can leave process.exitCode or PATH changed.
const restore = (): void => {
  if (savedPath === undefined) delete process.env.PATH;
  else process.env.PATH = savedPath;
  process.exitCode = undefined;
};
beforeEach(restore);
afterEach(restore);

/** Put a fake `claude` (a node script) alone on PATH; with no body PATH holds no claude at all. */
const fakeClaude = async (body: string | undefined): Promise<void> => {
  const bin = await createTestTempDirectory("rea-reviewer-bin-");
  if (body !== undefined) {
    await writeFile(join(bin, "claude"), `#!${process.execPath}\n${body}\n`);
    await chmod(join(bin, "claude"), 0o755);
  }
  process.env.PATH = bin;
};

/** A fake claude body that prints `output` as its whole stdout. */
const printing = (output: unknown): string =>
  `process.stdout.write(${JSON.stringify(JSON.stringify(output))});`;

/** A fake claude body that writes its argv to `record`, then answers. */
const recording = (record: string): string =>
  `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n${printing(OUTPUT)}`;

/** Serve one in-process call; `printed` is what the command itself wrote to stdout. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-reviewer", { version: "0", sync: false });
  registerInventionReviewerCommand(cli, pino({ level: "silent" }));
  const written: string[] = [];
  const spy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((text) => (written.push(String(text)), true));
  let stdout = "";
  let exitCode = 0;
  try {
    await cli.serve([...argv], {
      env: {},
      exit: (code) => {
        exitCode = code;
      },
      stdout: (text) => {
        stdout += text;
      },
    });
  } finally {
    spy.mockRestore();
  }
  return { exitCode, stdout, printed: written.join("") };
};

/** Run `invention-reviewer claude` with the given options and brief path. */
const run = (words: readonly string[]) =>
  serve(["invention-reviewer", "claude", ...words, "--json"]);

const briefFile = async (name = "review.md"): Promise<string> => {
  const dir = await createTestTempDirectory("rea-reviewer-brief-");
  const path = join(dir, name);
  await writeFile(path, "BRIEF");
  return path;
};

const read = (path: string): Promise<string> => readFile(path, "utf8");

/** The file the command writes beside a `.md` brief. */
const beside = (brief: string, suffix: string): string =>
  brief.replace(/\.md$/u, suffix);

/** A path in a new folder where a `recording` fake leaves its argv. */
const recordFile = async (): Promise<string> =>
  join(await createTestTempDirectory("rea-reviewer-argv-"), "argv.json");

const flagValue = (
  argv: readonly string[],
  flag: string,
): string | undefined => {
  const at = argv.indexOf(flag);
  return at < 0 ? undefined : argv[at + 1];
};

describe("invention-reviewer claude", () => {
  it("runs claude with the reviewer argv, opus and the review schema by default", async () => {
    // The command collects the child's stdout, so the fake records its argv in a file.
    const record = await recordFile();
    await fakeClaude(recording(record));
    await run([await briefFile()]);
    expect(process.exitCode).toBeUndefined();
    const argv = JSON.parse(await read(record)) as string[];
    // --bare when an API key can authenticate it, else --safe-mode; this environment's key decides.
    const keyed = (process.env.ANTHROPIC_API_KEY ?? "") !== "";
    expect(argv).toEqual(
      claudeReviewerArgs(
        "opus",
        claudeReviewerPrompt("BRIEF"),
        reviewerSchemaFor("review"),
        { isolation: [keyed ? "--bare" : "--safe-mode"] },
      ),
    );
  });

  it("passes the model, the completeness schema and the budget to claude", async () => {
    const record = await recordFile();
    await fakeClaude(recording(record));
    await run([
      "--model",
      "haiku",
      "--answer",
      "completeness",
      "--max-budget-usd",
      "0.75",
      await briefFile(),
    ]);
    expect(process.exitCode).toBeUndefined();
    const argv = JSON.parse(await read(record)) as string[];
    expect(flagValue(argv, "--model")).toBe("haiku");
    expect(flagValue(argv, "--max-budget-usd")).toBe("0.75");
    expect(flagValue(argv, "--json-schema")).toBe(
      reviewerSchemaFor("completeness"),
    );
    expect(flagValue(argv, "--tools")).toBe("Read,Glob,Grep");
  });

  it("hands the brief to claude as one argv word, through no shell", async () => {
    const record = await recordFile();
    await fakeClaude(recording(record));
    const brief = await briefFile();
    const text = 'Read "a b"; $HOME $(echo no) `echo no` *\nline two';
    await writeFile(brief, text);
    await run([brief]);
    const argv = JSON.parse(await read(record)) as string[];
    expect(argv[1]).toBe(claudeReviewerPrompt(text));
  });

  it("leaves claude no stdin to wait on", async () => {
    // An ignored stdin reaches the child as the null device, never as an open pipe or a terminal.
    const record = await recordFile();
    await fakeClaude(
      `const fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(record)}, String(fs.fstatSync(0).rdev === fs.statSync("/dev/null").rdev));\n${printing(OUTPUT)}`,
    );
    await run([await briefFile()]);
    expect(await read(record)).toBe("true");
  });

  it("prints only the answer and writes the answer and the cost beside the brief", async () => {
    // A real envelope carries kilobytes of usage and ids around the answer.
    const envelope = {
      ...OUTPUT,
      total_cost_usd: 0.125,
      usage: {
        input_tokens: 3,
        cache_creation_input_tokens: 4,
        cache_read_input_tokens: 5,
        output_tokens: 6,
        note: "x".repeat(6000),
      },
    };
    await fakeClaude(printing(envelope));
    const brief = await briefFile();
    await writeFile(beside(brief, ".fault.json"), "old");
    const result = await run([brief]);
    expect(existsSync(beside(brief, ".fault.json"))).toBe(false);
    expect(result.printed).toContain(`${ANSWER_JSON}\n`);
    expect(result.printed).not.toContain("xxxx");
    expect(result.printed).not.toContain("total_cost_usd");
    expect(await read(beside(brief, ".answer.json"))).toBe(ANSWER_JSON);
    expect(JSON.parse(await read(beside(brief, ".cost.json")))).toEqual({
      usd: 0.125,
      runs: 1,
      input_tokens: 12,
      output_tokens: 6,
    });
    expect(await read(brief)).toBe("BRIEF");
    expect(process.exitCode).toBeUndefined();
  });

  it("passes raw output on and writes no cost when the output is no envelope", async () => {
    await fakeClaude('process.stdout.write("not json");');
    const brief = await briefFile();
    const result = await run([brief]);
    expect(result.printed).toContain("not json\n");
    expect(await read(beside(brief, ".answer.json"))).toBe("not json");
    expect(existsSync(beside(brief, ".cost.json"))).toBe(false);
  });

  it("never writes the answer over a brief whose name does not end in .md", async () => {
    await fakeClaude(printing(OUTPUT));
    const brief = await briefFile("notes.txt");
    await run([brief]);
    expect(await read(brief)).toBe("BRIEF");
    expect(await read(`${brief}.answer.json`)).toBe(ANSWER_JSON);
    expect(await read(`${brief}.cost.json`)).toContain('"runs":1');
  });
});

describe("invention-reviewer claude failures", () => {
  it("keeps a provider fault beside the reviewer's answer and cost", async () => {
    const detail = "Claude AI usage limit reached|4102444800";
    const envelope = { is_error: true, result: detail, total_cost_usd: 0 };
    await fakeClaude(`${printing(envelope)}\nprocess.exitCode = 1;`);
    const brief = await briefFile();
    const result = await run([brief]);
    expect(result.printed).toContain(detail);
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(await read(beside(brief, ".fault.json")))).toEqual({
      class: "provider_limit",
      retry_at: "2100-01-01T00:00:00.000Z",
      detail,
    });
    expect(await read(beside(brief, ".cost.json"))).toContain('"usd":0');
  });

  it("exits 1 when claude reports an error with exit code 0", async () => {
    await fakeClaude(printing({ is_error: true, result: "rate limited" }));
    const result = await run([await briefFile()]);
    expect(process.exitCode).toBe(1);
    expect(result.printed).toContain("rate limited\n");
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
    await fakeClaude(printing(capped));
    const brief = await briefFile();
    const result = await run(["--max-budget-usd", "0.5", brief]);
    expect(result.printed).toContain(`${CAP_LINE}\n`);
    expect(result.printed).not.toContain("xxxx");
    expect(process.exitCode).toBe(1);
    expect(await read(beside(brief, ".answer.json"))).toBe(CAP_LINE);
    expect(await read(beside(brief, ".cost.json"))).toContain('"usd":0.51');
  });

  it("keeps claude's exit code", async () => {
    await fakeClaude(`${printing(OUTPUT)}\nprocess.exitCode = 4;`);
    await run([await briefFile()]);
    expect(process.exitCode).toBe(4);
  });

  it("fails cleanly when claude cannot be spawned", async () => {
    await fakeClaude(undefined);
    const brief = await briefFile();
    const result = await run([brief]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toContain("spawn claude ENOENT");
    expect(existsSync(beside(brief, ".answer.json"))).toBe(false);
  });

  it("fails cleanly on a missing brief, without starting claude", async () => {
    const record = await recordFile();
    await fakeClaude(recording(record));
    const result = await run([`${record}.missing.md`]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toMatch(/ENOENT/u);
    expect(existsSync(record)).toBe(false);
  });

  it("refuses an unknown answer kind without starting claude", async () => {
    const record = await recordFile();
    await fakeClaude(recording(record));
    const result = await run(["--answer", "verdict", await briefFile()]);
    expect(result.exitCode).not.toBe(0);
    expect(existsSync(record)).toBe(false);
  });

  it("admits only a plain decimal budget and a model of 1 to 64 characters, before claude starts", async () => {
    const record = await recordFile();
    await fakeClaude(recording(record));
    // String(1e-7) is "1e-7": a cap that small reaches the option with an exponent.
    const budget = await run(["--max-budget-usd", "1e-7", await briefFile()]);
    expect(budget.exitCode).not.toBe(0);
    expect(budget.stdout).toContain("Expected a decimal number of US dollars");
    for (const model of ["", "m".repeat(65)]) {
      const refused = await run(["--model", model, await briefFile()]);
      expect(refused.exitCode, model).not.toBe(0);
      expect(refused.stdout, model).toContain("VALIDATION_ERROR");
    }
    expect(existsSync(record)).toBe(false);
    const longest = "m".repeat(64);
    const admitted = await run(["--model", longest, await briefFile()]);
    expect(admitted.exitCode).toBe(0);
    const argv = JSON.parse(await read(record)) as string[];
    expect(flagValue(argv, "--model")).toBe(longest);
  });
});

describe("invention-reviewer help", () => {
  it("describes every argument and option", async () => {
    const help = await serve(["invention-reviewer", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const text of [
      "The reviewer preset",
      "Path to the review brief file",
      "--model",
      "--answer",
      "--max-budget-usd",
    ])
      expect(help.stdout, text).toContain(text);
    const undescribed = help.stdout
      .split("\n")
      .filter((line) => /^ {2}--\S+(?: <[^>]+>)?\s*$/u.test(line));
    expect(undescribed).toEqual([]);
  });

  it("states the default of --model and of --answer once", async () => {
    // Incur appends "(default: <value>)" to an option whose schema has a default.
    const help = await serve(["invention-reviewer", "--help"]);
    const lines = help.stdout.split("\n");
    for (const [flag, value] of [
      ["--model", "opus"],
      ["--answer", "review"],
    ] as const) {
      const line = lines.find((text) => text.startsWith(`  ${flag} `));
      expect(line, flag).toContain(`(default: ${value})`);
      expect(line?.match(/default/giu), flag).toHaveLength(1);
    }
  });

  it("advertises no single-dash word of two or more letters", async () => {
    // Incur reads such a word as stacked one-letter flags; cliOptionAliases.test.ts scans the
    // help of every registered command with this pattern.
    const help = await serve(["invention-reviewer", "--help"]);
    const words = [...help.stdout.matchAll(/(?:^|[\s,])-([a-z][\w-]+)/gmu)];
    expect(words.map((match) => match[0])).toEqual([]);
    expect(help.stdout).toContain("claude -p");
  });
});
