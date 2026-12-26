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
import { completenessAnswerJsonSchema } from "../domain/invention/inventionCompletenessAnswer.js";
import { DEFAULT_PLANNER_MODEL } from "../domain/invention/inventionModels.js";
import { reviewAnswerJsonSchema } from "../domain/invention/inventionReview.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { recordPresetRun } from "../invention/InventionRunFaultFile.js";
import { bareFlags } from "./inventionClaudeIsolation.js";
import type { CliInstance } from "./types.js";

const COMMAND = CLI_COMMANDS.inventionReviewer;

const PROMPT_HEADER =
  "You are a reviewer for IA. You may only read: use Read, Glob and Grep on the files the brief names. Answer with JSON only, matching the schema.";

/** Which answer the reviewer gives: findings on a node, or the completeness map of a goal. */
type AnswerKind = "review" | "completeness";

const budgetOf = (text: string | undefined): number | undefined =>
  text === undefined ? undefined : Number(text);

/** The prompt given to claude: the reviewer instructions followed by the brief. */
export const claudeReviewerPrompt = (brief: string): string =>
  `${PROMPT_HEADER}\n\n${brief}`;

/**
 * The `claude` argument vector (no shell), the same as the planner's: print mode, JSON output
 * constrained by `schema`, the isolation flags (`--bare` when an API key allows it, else
 * `--safe-mode`), and the three read-only tools under the default permission mode. No flag skips
 * permissions, and no tool writes a file or runs a command.
 */
export const claudeReviewerArgs = (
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

/** The JSON Schema, as compact text, that the answer of one kind must follow. */
export const reviewerSchemaFor = (answer: AnswerKind): string =>
  JSON.stringify(
    answer === "review"
      ? reviewAnswerJsonSchema()
      : completenessAnswerJsonSchema(),
  );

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
 * The reviewer's answer out of claude's `--output-format json` envelope: its `structured_output`
 * as compact JSON, else one line for an error that carries no answer (such as the per-run cap),
 * else its `result` text, else the raw output. The envelope (usage, costs, ids) is several
 * kilobytes, longer than the output tail IA keeps, so only the answer is passed on.
 */
export const reviewerAnswerFromEnvelope = (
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
  // `errorLineOf` knows the planner and the builder only, so the cap line is renamed here.
  const failed = errorLineOf(envelope, {
    kind: "planner",
    ...(capUsd !== undefined && { capUsd }),
  });
  if (failed !== null)
    return {
      answer: failed.replace("planner.max_run_usd", "reviewer.max_run_usd"),
      isError,
    };
  if (typeof envelope.result === "string")
    return { answer: envelope.result, isError };
  return { answer: stdout.trim(), isError };
};

/** Register `invention-reviewer`, a CLI-only reviewer preset that hands a brief to `claude -p`, read-only. */
export const registerInventionReviewerCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(COMMAND, {
    description:
      "Run a reviewer preset on an IA review brief. Usage: invention-reviewer claude [--model opus] [--answer review] <briefPath>. Runs claude -p (isolated with --bare when ANTHROPIC_API_KEY is set, else --safe-mode) with Read, Glob and Grep only, under the default permission mode, with a JSON schema for the answer that --answer picks: {findings} for review, {requirements} for completeness. It never skips permissions and has no tool that writes a file or runs a command. Prints only the answer (structured_output, else result), writes it to the brief's .answer.json file and the run's cost to its .cost.json file, and exits with claude's exit code (1 if claude reports an error; a run stopped at --max-budget-usd prints one line naming the cap).",
    args: z.object({
      preset: z.enum(["claude"]).describe("The reviewer preset"),
      briefPath: z.string().min(1).describe("Path to the review brief file"),
    }),
    options: z.object({
      model: z
        .string()
        .min(1)
        .max(64)
        .default(DEFAULT_PLANNER_MODEL)
        .describe("Claude model or alias"),
      answer: z
        .enum(["review", "completeness"])
        .default("review")
        .describe(
          "Answer schema the reviewer must follow: review findings or a completeness map",
        ),
      maxBudgetUsd: z
        .string()
        .regex(/^\d+(?:\.\d+)?$/u, "Expected a decimal number of US dollars")
        .optional()
        .describe("Dollar cap for the claude run (claude --max-budget-usd)"),
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, COMMAND, async () => {
        const briefFile = absoluteCallerPath(args.briefPath);
        const brief = await readFile(briefFile, "utf8");
        const capUsd = budgetOf(options.maxBudgetUsd);
        const ran = await runClaude(
          claudeReviewerArgs(
            options.model,
            claudeReviewerPrompt(brief),
            reviewerSchemaFor(options.answer),
            { isolation: bareFlags(process.env), maxBudgetUsd: capUsd },
          ),
        );
        const { answer, isError } = reviewerAnswerFromEnvelope(
          ran.stdout,
          capUsd,
        );
        await recordPresetRun(briefFile, ran.stdout, answer);
        process.stdout.write(`${answer}\n`);
        if (ran.code !== 0) process.exitCode ||= ran.code;
        else if (isError) process.exitCode ||= 1;
      }),
  });
};
