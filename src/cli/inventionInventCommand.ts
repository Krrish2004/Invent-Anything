import { z } from "incur";
import type { Logger } from "pino";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { createInventionService } from "../composition/invention.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { inventInputSchema } from "../domain/invention/inventionInventRequests.js";
import type { InventionProgressEvent } from "../domain/invention/inventionProgressEvents.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const writeProgress = (event: InventionProgressEvent): void => {
  process.stderr.write(`${JSON.stringify(event)}\n`);
};

/** Register `invent`, which turns a name and goal into a built, verified invention. CLI only. */
export const registerInventionInventCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.invent, {
    description:
      "Turn a name and goal into a working, verified invention: start or resume it, configure the claude planner and builder, then plan and build in rounds until complete or stuck, and verify. CLI only, not an MCP tool: one call runs for many minutes. When a reopened leaf is decided again, the files its superseded attempts wrote that the new decision does not plan and no other node owns are removed (listed in `removed`). At the end it runs the workspace's whole test suite once; a failing run is reported as a limitation, not a clean run. Citation findings appear in `reference_limitations` and leave the exit status unchanged. Use --progress for JSON events on stderr or --wait-limit <minutes> to wait for a known provider reset.",
    args: z.object({ name: z.string().min(1).max(200).describe("Name") }),
    options: z.object({
      goal: z.string().min(1).max(4000).describe("What the invention must do"),
      workspace: z.string().min(1).describe("Workspace directory"),
      plannerModel: inventInputSchema.shape.planner_model,
      builderModel: inventInputSchema.shape.builder_model,
      maxNodes: cliDecimalField(inventInputSchema.shape.max_nodes).describe(
        "Most nodes to plan in all, 1 to 500 (default 100)",
      ),
      rounds: cliDecimalField(inventInputSchema.shape.rounds).describe(
        "Most plan-then-build rounds, 1 to 20 (default 20)",
      ),
      progress: z
        .boolean()
        .default(false)
        .describe("Write progress events as JSON lines to stderr"),
      maxUsd: z
        .string()
        .regex(/^\d+(?:\.\d+)?$/u, "Expected a decimal number of US dollars")
        .optional()
        .describe("Stop once the claude spend reaches this many US dollars"),
      waitLimit: cliDecimalField(inventInputSchema.shape.wait_limit_minutes),
      nested: z
        .boolean()
        .optional()
        .describe("Plan and build nested inventions with a shared budget"),
      repair: z
        .boolean()
        .optional()
        .describe("Attempt bounded repairs of failing integration tests"),
      runner: z
        .enum(["node", "python", "c", "kernel", "kernel64"])
        .optional()
        .describe(
          "Project to write when the workspace has no test runner: node, python, c, kernel (i386) or kernel64 (x86_64). Both kernels support make test and make boot in QEMU.",
        ),
    }),
    run: ({ args, options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.invent, async () => {
          const service = createInventionService(
            process.env,
            options.progress ? { progress: writeProgress } : undefined,
          );
          const result = await service.invent(
            {
              workspace: absoluteCallerPath(options.workspace),
              name: args.name,
              goal: options.goal,
              ...(options.plannerModel !== undefined && {
                planner_model: options.plannerModel,
              }),
              ...(options.builderModel !== undefined && {
                builder_model: options.builderModel,
              }),
              max_nodes: options.maxNodes,
              rounds: options.rounds,
              ...(options.maxUsd !== undefined && {
                max_usd: Number(options.maxUsd),
              }),
              ...(options.waitLimit !== undefined && {
                wait_limit_minutes: options.waitLimit,
              }),
              ...(options.runner !== undefined && { runner: options.runner }),
              ...(options.nested && { nested: true }),
              ...(options.repair && { repair: true }),
            },
            signal,
          );
          if (!result.ok) return projectAnalysisError(result.error);
          const { verification, limitations } = result.value;
          if (verification?.ok === false || (limitations?.length ?? 0) > 0)
            process.exitCode ||= 1;
          return result.value;
        }),
      ),
  });
};
