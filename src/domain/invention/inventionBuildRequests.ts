import { z } from "zod";
import * as F from "./inventionRequestFields.js";
import { inventionMutationIgnoreSchema } from "./inventionMutationScore.js";
import { INVENTION_MAX_BUILD_TEST_FILES } from "./inventionLedger.js";

/** Input of the tool that submits the files and test command of a built node. */
export const submitInventionBuildInputSchema = z.strictObject({
  workspace: F.workspace,
  node_id: F.nodeId,
  files: F.relativePaths("the implementation files"),
  test_files: F.relativePaths("the test files", INVENTION_MAX_BUILD_TEST_FILES),
  edited_files: F.relativePaths("existing files this build edited"),
  require_red: z
    .boolean()
    .default(false)
    .describe(
      "Require a completed nonzero test exit with the implementation stubbed. A timeout does not qualify.",
    ),
  expected_revision: F.expectedRevision,
  agent: z
    .string()
    .min(1)
    .max(64)
    .exactOptional()
    .describe("Name of the builder agent that claimed this node."),
  isolate: z
    .boolean()
    .exactOptional()
    .describe(
      "True to run the red and mutation checks in a temporary copy of the workspace.",
    ),
  require_mutation: z
    .strictObject({
      min_score: z
        .number()
        .min(0)
        .max(1)
        .default(0.6)
        .describe("Smallest killed/mutants ratio that passes, 0 to 1."),
      max_mutants: z
        .int()
        .min(1)
        .max(20)
        .default(8)
        .describe("Most mutants to try, 1 to 20."),
      ignore: z
        .array(inventionMutationIgnoreSchema)
        .max(64)
        .exactOptional()
        .describe("Surviving mutants judged harmless; they leave the score."),
    })
    .exactOptional()
    .describe("Require the tests to kill mutants of the implementation."),
  test_command: z
    .array(z.string().min(1).max(4096))
    .min(1)
    .max(2048)
    .exactOptional()
    .describe(
      "Command to run the tests; the first item is the executable and no shell is used. Omit it to use the workspace's test runner.",
    ),
  timeout_ms: z
    .int()
    .min(1000)
    .max(3_600_000)
    .default(300_000)
    .describe("Milliseconds to wait for the test command, 1000 to 3600000."),
});

/** Input of the tool that inspects an invention. */
export const inspectInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  view: z
    .enum([
      "summary",
      "tree",
      "node",
      "brief",
      "diagram",
      "history",
      "waves",
      "report",
      "claims",
      "plan",
      "architecture",
      "impact",
      "html",
      "digest",
      "bom",
      "defects",
    ])
    .default("summary")
    .describe(
      "summary for progress, tree for every node, node for one node (needs node_id), brief for the written brief, diagram for the tree diagram, history for recent events, waves for the parallel build schedule, report for a written report, claims for live builder claims, plan for the Markdown plan, architecture for the design snapshot and next research or build step, impact for the nodes a change since `since` touches, html for a self-contained page, digest for a node's subtree digest (needs node_id), bom for the bill of materials of existing-software leaves, defects for open failing cases grouped from .ia/defects.jsonl.",
    ),
  node_id: F.nodeId.optional(),
  verify_files: z
    .boolean()
    .default(false)
    .describe("True to re-hash built files and report any that changed."),
  limit: z
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Most events the history view returns, 1 to 500."),
  since: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._/@{}~^][A-Za-z0-9._/@{}~^-]*$/u)
    .exactOptional()
    .describe(
      "Git ref the impact view compares against, for example main or HEAD~1.",
    ),
});

/** Parsed input of the build submission tool. */
export type SubmitInventionBuildInput = z.output<
  typeof submitInventionBuildInputSchema
>;

/** Parsed input of the inspect tool. */
export type InspectInventionInput = z.output<
  typeof inspectInventionInputSchema
>;
