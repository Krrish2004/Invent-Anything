import { bareFlags } from "./inventionClaudeIsolation.js";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import {
  errorLineOf,
  parseClaudeEnvelope,
} from "../domain/invention/inventionClaudeEnvelope.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { recordPresetRun } from "../invention/InventionRunFaultFile.js";
import type { CliInstance } from "./types.js";
import { DEFAULT_BUILDER_MODEL as DEFAULT_MODEL } from "../domain/invention/inventionModels.js";

const PROMPT_HEADER =
  "You are a builder for IA. Implement exactly the node described in the brief below: write the planned implementation files and their tests, run the tests, and stop. Touch no other files.";

/**
 * Tools the builder may use: file tools, plus Bash only to run tests with the runners IA scaffolds
 * or detects (node, vitest, pytest, go, cargo, and `make test` and `make boot` for C and kernel
 * workspaces; `make boot` boots the kernel in QEMU). Each runs code in the workspace, which the
 * builder can already edit, so none adds power beyond `npm test`.
 */
export const CLAUDE_BUILDER_TOOLS = [
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "Bash(npm test:*)",
  "Bash(npx vitest:*)",
  "Bash(node --test:*)",
  "Bash(python -m pytest:*)",
  "Bash(python3 -m pytest:*)",
  "Bash(go test:*)",
  "Bash(cargo test:*)",
  "Bash(make test:*)",
  "Bash(make boot:*)",
] as const;

const budgetOf = (text: string | undefined): number | undefined =>
  text === undefined ? undefined : Number(text);

/** The prompt given to claude: the builder instructions followed by the brief. */
export const claudeBuilderPrompt = (brief: string): string =>
  `${PROMPT_HEADER}\n\n${brief}`;

/**
 * The `claude` argument vector (no shell): print mode, the chosen model, the isolation flags
 * (`--bare` when an API key allows it), only the tools above
 * (Bash limited to test runners), and edits applied without prompting. The prompt comes right
 * after `-p` because `--tools` and `--allowedTools` take a list. No flag skips permissions.
 */
export const claudeBuilderArgs = (
  model: string,
  prompt: string,
  isolation: readonly string[] = [],
  maxBudgetUsd?: number,
): string[] => [
  "-p",
  prompt,
  "--model",
  model,
  ...(maxBudgetUsd === undefined
    ? []
    : ["--max-budget-usd", String(maxBudgetUsd)]),
  ...isolation,
  "--output-format",
  "json",
  "--permission-mode",
  "acceptEdits",
  "--tools",
  "Read,Write,Edit,Glob,Grep,Bash",
  "--allowedTools",
  CLAUDE_BUILDER_TOOLS.join(","),
];

/** Run claude, collecting its stdout; stderr passes through. Resolves with the exit code and stdout. */
const runClaude = (
  args: readonly string[],
): Promise<{ code: number; stdout: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn("claude", args, {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "inherit"],
    });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.once("error", reject);
    child.once("close", (code, signal) =>
      resolve({
        code: code ?? (signal === null ? 1 : 128),
        stdout: Buffer.concat(chunks).toString("utf8"),
      }),
    );
  });

/**
 * The envelope's `result` text for the attempt log (the raw output when it is no envelope; one line
 * for an error without a result, such as the per-run cap), and whether it reports an error.
 */
const logOf = (
  stdout: string,
  capUsd: number | undefined,
): { text: string; isError: boolean } => {
  const envelope = parseClaudeEnvelope(stdout);
  if (envelope === null) return { text: stdout, isError: false };
  const failed = errorLineOf(envelope, {
    kind: "builder",
    ...(capUsd !== undefined && { capUsd }),
  });
  return {
    text:
      failed ?? (typeof envelope.result === "string" ? envelope.result : ""),
    isError: envelope.is_error === true,
  };
};

/** Register `invention-builder`, a CLI-only builder preset that hands a brief to `claude -p`. */
export const registerInventionBuilderCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionBuilder, {
    description:
      "Run a builder preset on an IA brief in the current directory. Usage: invention-builder claude [--model sonnet] <briefPath>. Runs claude -p with Read, Write, Edit, Glob, Grep and test-runner Bash only; exits with claude's exit code (1 if claude reports an error; a run stopped at --max-budget-usd logs one line naming the cap).",
    args: z.object({
      preset: z.enum(["claude"]).describe("The builder preset"),
      briefPath: z.string().min(1).describe("Path to the brief file"),
    }),
    options: z.object({
      model: z
        .string()
        .min(1)
        .max(64)
        .default(DEFAULT_MODEL)
        .describe("Claude model or alias"),
      maxBudgetUsd: z
        .string()
        .regex(/^\d+(?:\.\d+)?$/u, "Expected a decimal number of US dollars")
        .optional()
        .describe("Dollar cap for the claude run (claude --max-budget-usd)"),
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionBuilder, async () => {
        const briefFile = absoluteCallerPath(args.briefPath);
        const brief = await readFile(briefFile, "utf8");
        const ran = await runClaude(
          claudeBuilderArgs(
            options.model,
            claudeBuilderPrompt(brief),
            bareFlags(process.env),
            budgetOf(options.maxBudgetUsd),
          ),
        );
        const { text, isError } = logOf(
          ran.stdout,
          budgetOf(options.maxBudgetUsd),
        );
        await recordPresetRun(briefFile, ran.stdout);
        if (text !== "")
          process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
        const code = ran.code === 0 && isError ? 1 : ran.code;
        if (code !== 0) process.exitCode ||= code;
        return { preset: args.preset, exit_code: code };
      }),
  });
};
