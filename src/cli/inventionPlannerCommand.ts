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
import { plannerAnswerJsonSchema } from "../domain/invention/inventionPlannerSchema.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { recordPresetRun } from "../invention/InventionRunFaultFile.js";
import type { CliInstance } from "./types.js";
import { DEFAULT_PLANNER_MODEL as DEFAULT_MODEL } from "../domain/invention/inventionModels.js";

const PROMPT_HEADER =
  "You are a planner for IA. Read the brief and answer with JSON only, matching the schema.";

const budgetOf = (text: string | undefined): number | undefined =>
  text === undefined ? undefined : Number(text);

/** The prompt given to claude: the planner instructions followed by the brief. */
export const claudePlannerPrompt = (brief: string): string =>
  `${PROMPT_HEADER}\n\n${brief}`;

/**
 * The `claude` argument vector (no shell): print mode, JSON output constrained by `schema`,
 * the isolation flags (`--bare` when an API key allows it, else `--safe-mode`), and read-only tools under the default
 * permission mode. No flag skips permissions.
 */
export const claudePlannerArgs = (
  model: string,
  prompt: string,
  schema: string,
  extra: {
    readonly isolation?: readonly string[];
    readonly maxBudgetUsd?: number | undefined;
  } = {},
): string[] => [
  "-p",
  prompt,
  "--model",
  model,
  ...(extra.maxBudgetUsd === undefined
    ? []
    : ["--max-budget-usd", String(extra.maxBudgetUsd)]),
  ...(extra.isolation ?? []),
  "--output-format",
  "json",
  "--json-schema",
  schema,
  "--permission-mode",
  "default",
  "--tools",
  "Read,Glob,Grep",
];

/** Run claude with stdout passed through unchanged; resolve with its exit code. */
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
 * The planner's answer out of claude's `--output-format json` envelope: its `structured_output`
 * as compact JSON, else its `result` text, else the raw output. The envelope (usage, costs, ids)
 * is several kilobytes, longer than the output tail IA keeps, so only the answer is passed on.
 */
export const planAnswerFromEnvelope = (
  stdout: string,
  capUsd?: number,
): { readonly answer: string; readonly isError: boolean } => {
  const envelope = parseClaudeEnvelope(stdout);
  if (envelope === null) return { answer: stdout.trim(), isError: false };
  const isError = envelope.is_error === true;
  if (
    envelope.structured_output !== undefined &&
    envelope.structured_output !== null
  )
    return { answer: JSON.stringify(envelope.structured_output), isError };
  const failed = errorLineOf(envelope, {
    kind: "planner",
    ...(capUsd !== undefined && { capUsd }),
  });
  if (failed !== null) return { answer: failed, isError };
  if (typeof envelope.result === "string")
    return { answer: envelope.result, isError };
  return { answer: stdout.trim(), isError };
};

/** Register `invention-planner`, a CLI-only planner preset that hands a brief to `claude -p`, read-only. */
export const registerInventionPlannerCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionPlanner, {
    description:
      "Run a planner preset on an IA planning brief. Usage: invention-planner claude [--model opus] <briefPath>. Runs claude -p (isolated with --bare when ANTHROPIC_API_KEY is set, else --safe-mode) with Read, Glob and Grep only and a JSON schema for {knowledge, decision}; prints only the answer (structured_output, else result), writes it to the brief's .answer.json file, and exits with claude's exit code (1 if claude reports an error; a run stopped at --max-budget-usd prints one line naming the cap).",
    args: z.object({
      preset: z.enum(["claude"]).describe("The planner preset"),
      briefPath: z.string().min(1).describe("Path to the planning brief file"),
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
    run: ({ options, args }) =>
      logCliCommand(logger, CLI_COMMANDS.inventionPlanner, async () => {
        const briefFile = absoluteCallerPath(args.briefPath);
        const brief = await readFile(briefFile, "utf8");
        const schema = JSON.stringify(plannerAnswerJsonSchema());
        const ran = await runClaude(
          claudePlannerArgs(options.model, claudePlannerPrompt(brief), schema, {
            isolation: bareFlags(process.env),
            maxBudgetUsd: budgetOf(options.maxBudgetUsd),
          }),
        );
        const { answer, isError } = planAnswerFromEnvelope(
          ran.stdout,
          budgetOf(options.maxBudgetUsd),
        );
        await recordPresetRun(briefFile, ran.stdout, answer);
        process.stdout.write(`${answer}\n`);
        if (ran.code !== 0) process.exitCode ||= ran.code;
        else if (isError) process.exitCode ||= 1;
      }),
  });
};
