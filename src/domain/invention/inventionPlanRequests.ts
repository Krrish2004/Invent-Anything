import { z } from "zod";
import { planPanelSchema } from "./inventionPlanPanel.js";
import * as F from "./inventionRequestFields.js";

/** The planner a workspace configures: a command or a preset, with attempts and a timeout. */
export const plannerConfigSchema = z
  .strictObject({
    command: z
      .array(z.string().min(1).max(4096))
      .min(1)
      .max(64)
      .exactOptional()
      .describe("The planner command; the brief path is appended."),
    preset: z
      .literal("claude")
      .exactOptional()
      .describe("A built-in planner instead of command: claude."),
    model: z
      .string()
      .min(1)
      .max(64)
      .exactOptional()
      .describe("Model for the claude preset (default opus)."),
    small_model: z
      .string()
      .min(1)
      .max(64)
      .exactOptional()
      .describe(
        "Model for the first attempts on a node at small_depth or deeper (claude preset only; an explicit command ignores it). A refused node is retried once with model.",
      ),
    small_depth: z
      .int()
      .min(1)
      .max(16)
      .exactOptional()
      .describe(
        "A node whose id has at least this many parts is planned with small_model (3 when unset).",
      ),
    max_run_usd: z
      .number()
      .positive()
      .max(1000)
      .exactOptional()
      .describe(
        "Dollar cap for one planner run (claude preset: --max-budget-usd).",
      ),
    concurrency: z
      .int()
      .min(1)
      .max(3)
      .default(1)
      .describe("Open nodes planned at once, 1 to 3."),
    timeout_ms: z
      .int()
      .min(1000)
      .max(3_600_000)
      .default(600_000)
      .describe("Time one planner run may take."),
    attempts: z
      .int()
      .min(1)
      .max(3)
      .default(2)
      .describe("Tries per node, 1 to 3."),
    panel: planPanelSchema
      .exactOptional()
      .describe(
        "Ask independent planners near the root and let a judge decide.",
      ),
  })
  .refine(
    (planner) =>
      (planner.command === undefined) !== (planner.preset === undefined),
    "give exactly one of command and preset",
  );

/** Input of the tool that plans the tree by running the configured planner on each open node. */
export const planInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  apply: z
    .boolean()
    .default(false)
    .describe(
      "True to run the planner and apply its answers; false lists the nodes it would plan.",
    ),
  max_nodes: z
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Most nodes to plan in this call, 1 to 500."),
  node_ids: z
    .array(F.nodeId)
    .min(1)
    .max(500)
    .exactOptional()
    .describe("Only these nodes; default every node that needs planning."),
  panel: planPanelSchema
    .exactOptional()
    .describe("Panel for this call; wins over planner.panel of the config."),
  nested: z
    .boolean()
    .exactOptional()
    .describe(
      "True to offer nested inventions to the planner: a subsystem with its own ledger in a workspace folder.",
    ),
});

/** Parsed input of the plan tool. */
export type PlanInventionInput = z.output<typeof planInventionInputSchema>;
