import { z } from "zod";
import * as F from "./inventionRequestFields.js";
import { configureInventionInputSchema } from "./inventionMaintenanceRequests.js";
import { plannerConfigSchema } from "./inventionPlanRequests.js";

/** Input of the command that turns a name and a goal into a built, verified invention. */
export const inventInputSchema = z.strictObject({
  workspace: F.workspace,
  name: z.string().min(1).max(200).describe("The invention's name."),
  goal: z.string().min(1).max(4000).describe("What the invention must do."),
  planner: plannerConfigSchema
    .exactOptional()
    .describe(
      "Planner to write into .ia/config.json; the config wins if absent.",
    ),
  builder: configureInventionInputSchema.shape.builder.describe(
    "Builder to write into .ia/config.json; the config wins if absent.",
  ),
  planner_model: plannerConfigSchema.shape.model.describe(
    "Claude planner model, for example opus. Keeps other saved Claude planner settings.",
  ),
  builder_model: configureInventionInputSchema.shape.builder
    .unwrap()
    .shape.model.describe(
      "Claude builder model, for example sonnet. Keeps other saved Claude builder settings.",
    ),
  max_nodes: z
    .int()
    .min(1)
    .max(500)
    .default(100)
    .describe("Most nodes to plan across all rounds, 1 to 500."),
  rounds: z
    .int()
    .min(1)
    .max(20)
    .default(20)
    .describe("Most plan-then-build rounds, 1 to 20."),
  verify: z.boolean().default(true).describe("True to verify at the end."),
  max_usd: z
    .number()
    .positive()
    .max(10_000)
    .exactOptional()
    .describe(
      "Stop before the next planner or builder run once the claude spend reaches this many US dollars.",
    ),
  wait_limit_minutes: z
    .int()
    .min(1)
    .max(1440)
    .exactOptional()
    .describe(
      "Maximum minutes to wait for a provider limit with a known reset time.",
    ),
  runner: z
    .enum(["node", "python", "c", "kernel", "kernel64"])
    .exactOptional()
    .describe(
      "When the workspace has no detectable test runner, write a minimal project for node (node --test), python (pytest), c (make test), kernel (freestanding i386 with a QEMU boot target), or kernel64 (freestanding x86_64 in long mode with a qemu-system-x86_64 boot target).",
    ),
  nested: z
    .boolean()
    .exactOptional()
    .describe(
      "True to offer nested inventions to the planner, build them in their own folders, and pass this option to their runs.",
    ),
  repair: z
    .boolean()
    .exactOptional()
    .describe("True to repair failed glue builds and try the glue again."),
});

/** Parsed input of the invent command. */
export type InventInput = z.output<typeof inventInputSchema>;
