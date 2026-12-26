import { z } from "zod";
import * as P from "../localPath.js";
import { plannerConfigSchema } from "./inventionPlanRequests.js";
import * as F from "./inventionRequestFields.js";
import { reviewerConfigSchema } from "./inventionReviewConfig.js";
import { testLimitsSchema } from "./inventionTimeLimits.js";

export { reverifyInventionInputSchema } from "./inventionReverifyRequests.js";

/** Input of the tool that places new workspace files into an existing tree. */
export const extendInventionTreeInputSchema = z.strictObject({
  workspace: F.workspace,
  files: z
    .array(P.localPathStringSchema.max(1024))
    .min(1)
    .max(64)
    .describe("1 to 64 new workspace-relative files to place in the tree."),
  apply: z
    .boolean()
    .default(false)
    .describe("True to insert the placements; false previews them."),
  expected_revision: F.expectedRevision,
});

/** Input of the tool that verifies an invention, with optional tests and completeness review. */
export const verifyInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  report: z
    .enum(["json", "junit"])
    .default("json")
    .describe("junit adds a JUnit XML report for CI."),
  whole_suite: z
    .boolean()
    .default(false)
    .describe(
      "True to also run the workspace's test runner once over everything; a failure is a verification problem.",
    ),
  completeness: z
    .boolean()
    .exactOptional()
    .describe(
      "True to run the completeness critic using the reviewer in .ia/config.json.",
    ),
});

/** Input of the tool that adopts existing workspace files into the tree. */
export const adoptInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  name: z
    .string()
    .min(1)
    .max(200)
    .exactOptional()
    .describe(
      "Name of a bootstrapped invention; the workspace directory's name by default.",
    ),
  goal: z
    .string()
    .min(1)
    .max(4000)
    .exactOptional()
    .describe("Goal of a bootstrapped invention."),
  files: z
    .array(P.localPathStringSchema.max(1024))
    .min(1)
    .max(512)
    .describe(
      "1 to 512 existing workspace-relative source files to adopt; with no invention yet, they bootstrap one.",
    ),
  apply: z
    .boolean()
    .default(false)
    .describe(
      "True to adopt; false previews placements and drafted decisions.",
    ),
  build: z
    .boolean()
    .default(true)
    .describe("True to build and reverify until the tree is complete."),
  require_red: z
    .boolean()
    .default(false)
    .describe("True to require each new leaf's tests to fail without it."),
  concurrency: z
    .int()
    .min(1)
    .max(8)
    .default(1)
    .describe(
      "Nodes built at once when they do not depend on each other, 1 to 8.",
    ),
  expected_revision: F.expectedRevision,
});

const runnerCommand = z.array(z.string().min(1).max(4096)).min(1).max(64);

/** Input of the tool that writes the workspace's IA configuration, detecting the test runner on request. */
export const configureInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  detect: z
    .boolean()
    .default(false)
    .describe(
      "True to infer the test runner from package.json, pytest, go.mod or Cargo.toml.",
    ),
  test_runner: z
    .strictObject({
      command: runnerCommand,
      focused_command: runnerCommand.exactOptional(),
      focused_pattern: z.string().min(1).max(500).exactOptional(),
      exclusive: z
        .enum(["focused", "all"])
        .exactOptional()
        .describe(
          "Commands that cannot run beside each other: focused for the focused command, all for every runner command. IA runs them one at a time.",
        ),
      batch: z
        .strictObject({
          command: runnerCommand
            .exactOptional()
            .describe(
              "The batched run's own runner command, when the per-leaf command is a wrapper that cannot take report flags.",
            ),
          args: z.array(z.string().min(1).max(4096)).min(1).max(32),
          format: z.enum(["vitest-json", "jest-json", "junit"]),
        })
        .exactOptional()
        .describe(
          "One command for a whole round of test files: its args after the runner command, with {report} for the report path, and the report format.",
        ),
    })
    .exactOptional()
    .describe("An explicit runner; wins over detection."),
  builder: z
    .strictObject({
      command: runnerCommand
        .exactOptional()
        .describe("The builder command; the brief path is appended."),
      preset: z
        .literal("claude")
        .exactOptional()
        .describe("A built-in builder instead of command: claude."),
      model: z
        .string()
        .min(1)
        .max(64)
        .exactOptional()
        .describe("Model for the claude preset (default sonnet)."),
      small_model: z
        .string()
        .min(1)
        .max(64)
        .exactOptional()
        .describe(
          "Model for the first attempt of a small leaf (claude preset only; an explicit command ignores it). A failed small attempt is retried with model.",
        ),
      small_loc: z
        .int()
        .min(1)
        .max(120)
        .exactOptional()
        .describe(
          "A leaf whose estimated_loc is at most this is small (dispatch uses 40 when unset).",
        ),
      max_run_usd: z
        .number()
        .positive()
        .max(1000)
        .exactOptional()
        .describe(
          "Dollar cap for one builder run (claude preset: --max-budget-usd).",
        ),
      concurrency: z
        .int()
        .min(1)
        .max(3)
        .default(1)
        .describe("Leaves built at once, 1 to 3."),
      timeout_ms: z
        .int()
        .min(1000)
        .max(3_600_000)
        .default(600_000)
        .describe("Time one builder run may take."),
      attempts: z
        .int()
        .min(1)
        .max(3)
        .default(2)
        .describe("Tries per leaf, 1 to 3."),
    })
    .refine(
      (builder) =>
        (builder.command === undefined) !== (builder.preset === undefined),
      "give exactly one of command and preset",
    )
    .exactOptional()
    .describe("The command that builds a leaf from its brief."),
  planner: plannerConfigSchema
    .exactOptional()
    .describe("The command that plans the tree from a brief per node."),
  reviewer: reviewerConfigSchema
    .exactOptional()
    .describe("The read-only reviewer for built leaves and completeness."),
  registries: z
    .array(z.enum(["npm", "pypi", "crates", "github"]))
    .max(4)
    .refine((names) => new Set(names).size === names.length, "must be unique")
    .exactOptional()
    .describe("Registries searched for prior art."),
  test_limits: testLimitsSchema
    .exactOptional()
    .describe("Test and suite timeouts, boot repeats, and retries."),
  apply: z
    .boolean()
    .default(false)
    .describe("True to write .ia/config.json; false previews it."),
});

/** Input of the tool that switches every glue-free split to integration none. */
export const tidyInventionTreeInputSchema = z.strictObject({
  workspace: F.workspace,
  apply: z
    .boolean()
    .default(false)
    .describe("True to switch the splits; false previews them."),
  expected_revision: F.expectedRevision,
});
