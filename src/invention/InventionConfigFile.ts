import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import writeFileAtomic from "write-file-atomic";
import { z } from "zod";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import type { PlanPanel } from "../domain/invention/inventionPlanPanel.js";
import { plannerConfigSchema } from "../domain/invention/inventionPlanRequests.js";
import {
  reviewerConfigSchema,
  type ReviewerConfig,
} from "../domain/invention/inventionReviewConfig.js";
import type { InventionTestRunner } from "../domain/invention/inventionTestDiscovery.js";
import {
  testLimitsSchema,
  type TestLimitsConfig,
} from "../domain/invention/inventionTimeLimits.js";
import { err, ok, type Result } from "../domain/result.js";
import { safeParseJson } from "../domain/safeJson.js";

const argument = z.string().min(1).max(4096);
const command = z.array(argument).min(1).max(64);

const compiles = (pattern: string): boolean => {
  try {
    new RegExp(pattern, "u");
    return true;
  } catch {
    return false;
  }
};

const registries = z
  .array(z.enum(["npm", "pypi", "crates", "github"]))
  .max(4)
  .refine((names) => new Set(names).size === names.length, "must be unique");

const inventionConfigSchema = z.strictObject({
  test_runner: z
    .strictObject({
      command,
      focused_command: command.exactOptional(),
      focused_pattern: z
        .string()
        .min(1)
        .max(1024)
        .refine(compiles, "must be a valid regular expression")
        .exactOptional(),
      exclusive: z.enum(["focused", "all"]).exactOptional(),
      batch: z
        .strictObject({
          command: command.exactOptional(),
          args: z.array(argument).min(1).max(32),
          format: z.enum(["vitest-json", "jest-json", "junit"]),
        })
        .exactOptional(),
    })
    .exactOptional(),
  builder: z
    .strictObject({
      command: command.exactOptional(),
      preset: z.literal("claude").exactOptional(),
      model: z.string().min(1).max(64).exactOptional(),
      small_model: z.string().min(1).max(64).exactOptional(),
      small_loc: z.int().min(1).max(120).exactOptional(),
      max_run_usd: z.number().positive().max(1000).exactOptional(),
      concurrency: z.int().min(1).max(3).default(1),
      timeout_ms: z.int().min(1000).max(3_600_000).default(600_000),
      attempts: z.int().min(1).max(3).default(2),
    })
    .refine(
      (builder) =>
        (builder.command === undefined) !== (builder.preset === undefined),
      "give exactly one of command and preset",
    )
    .exactOptional(),
  planner: plannerConfigSchema.exactOptional(),
  reviewer: reviewerConfigSchema.exactOptional(),
  registries: registries.exactOptional(),
  test_limits: testLimitsSchema.exactOptional(),
});

/** The workspace configuration read from `.ia/config.json`. */
export type InventionConfig = z.output<typeof inventionConfigSchema>;

const refuse = (operation: string, userMessage: string) =>
  err<AnalysisError>(new AnalysisInputError(operation, { userMessage }));

const errorCode = (cause: unknown): string => {
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    return String(cause.code);
  }
  return cause instanceof Error ? cause.message : String(cause);
};

const checkConfig = (
  value: unknown,
  path: string,
  operation: string,
): Result<InventionConfig, AnalysisError> => {
  const checked = inventionConfigSchema.safeParse(value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return refuse(
    operation,
    `Config ${path} does not match the config schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Location of the configuration file inside a workspace. */
export const inventionConfigPath = (workspace: string): string =>
  join(workspace, ".ia", "config.json");

/** Reads `.ia/config.json`; a missing file is `{}`. */
export const readInventionConfig = async (
  workspace: string,
  operation: string,
): Promise<Result<InventionConfig, AnalysisError>> => {
  const path = inventionConfigPath(workspace);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return errorCode(cause) === "ENOENT"
      ? ok({})
      : refuse(operation, `Cannot read config ${path}: ${errorCode(cause)}`);
  }
  const parsed = safeParseJson(text);
  if (!parsed.ok) {
    return refuse(
      operation,
      `Config ${path} is not valid JSON: ${parsed.error}`,
    );
  }
  return checkConfig(parsed.value, path, operation);
};

/** Atomically replaces `.ia/config.json`; the workspace directory must already exist. */
export const writeInventionConfig = async (
  workspace: string,
  config: Readonly<{
    test_runner?: InventionTestRunner;
    builder?: Readonly<{
      command?: readonly string[];
      preset?: "claude";
      model?: string;
      small_model?: string;
      small_loc?: number;
      max_run_usd?: number;
      concurrency?: number;
      timeout_ms?: number;
      attempts?: number;
    }>;
    planner?: Readonly<{
      command?: readonly string[];
      preset?: "claude";
      model?: string;
      small_model?: string;
      small_depth?: number;
      max_run_usd?: number;
      concurrency?: number;
      timeout_ms?: number;
      attempts?: number;
      panel?: PlanPanel;
    }>;
    reviewer?: ReviewerConfig;
    registries?: readonly ("npm" | "pypi" | "crates" | "github")[];
    test_limits?: TestLimitsConfig;
  }>,
  operation: string,
): Promise<Result<null, AnalysisError>> => {
  const path = inventionConfigPath(workspace);
  const checked = checkConfig(config, path, operation);
  if (!checked.ok) return checked;
  try {
    if (!(await stat(workspace)).isDirectory())
      return refuse(operation, `Workspace ${workspace} is not a directory`);
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFileAtomic(path, `${JSON.stringify(checked.value, null, 2)}\n`, {
      encoding: "utf8",
    });
    return ok(null);
  } catch (cause: unknown) {
    return refuse(
      operation,
      `Cannot write config ${path}: ${errorCode(cause)}`,
    );
  }
};
