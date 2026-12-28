import { z } from "incur";
import type { Logger } from "pino";
import {
  executeEngineering,
  type EngineeringOperation,
} from "../application/EngineeringOperations.js";
import { guidanceOperations } from "../application/EngineeringGuidance.js";
import {
  recoverSettings,
  settingsOperations,
} from "../config/engineeringSettings.js";
import { projectOperations } from "../application/projectOperations.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { logCliCommand } from "../cliLogging.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

export function registerEngineeringCommands(cli: CliInstance, logger: Logger) {
  const run = (tool: EngineeringOperation, input: unknown) =>
    withCommandCancellation((signal) =>
      logCliCommand(logger, tool.name, async () => {
        const result = await executeEngineering(tool, input, signal);
        return result.ok ? result.value : projectAnalysisError(result.error);
      }),
    );
  const invalid = (name: string, userMessage: string) =>
    logCliCommand(logger, name, async () =>
      projectAnalysisError(new AnalysisInputError(name, { userMessage })),
    );
  cli.command("guidance", {
    description: "Search installed IA guidance or read a returned locator.",
    args: z.object({}),
    options: z.object({
      action: z.enum(["search", "read"]).default("search"),
      query: z.string().optional(),
      locator: z.string().optional(),
      limit: z.number().int().optional(),
      cursor: z.string().optional(),
    }),
    run: ({ options }) => {
      const { action, ...fields } = options;
      const input = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      );
      return run(
        action === "search"
          ? guidanceOperations.search_guidance
          : guidanceOperations.read_guidance_section,
        input,
      );
    },
  });
  cli.command("config", {
    description:
      "Inspect effective IA settings or preview a user setting change. Add --apply to save.",
    args: z.object({}),
    options: z.object({
      recover: z
        .boolean()
        .optional()
        .describe(
          "Preview moving invalid settings to a backup. Add --apply to recover.",
        ),
      get: z.string().optional(),
      set: z.string().optional().describe("NAME=value"),
      unset: z.string().optional(),
      workspace: z.string().optional(),
      apply: z.boolean().optional(),
    }),
    run: ({ options }) => {
      const { get, set, unset, workspace, apply } = options;
      if (options.recover) {
        if ([get, set, unset, workspace].some((value) => value !== undefined))
          return invalid("config", "Use --recover alone or with --apply.");
        return recoverConfig(logger, apply === true);
      }
      if (set !== undefined || unset !== undefined) {
        if (
          get !== undefined ||
          workspace !== undefined ||
          (unset !== undefined && set !== undefined)
        )
          return invalid(
            "config",
            "Use exactly one of --set NAME=value or --unset NAME for user settings.",
          );
        if (set !== undefined) {
          const pos = set.indexOf("=");
          if (pos < 1) return invalid("config", "Expected --set NAME=value.");
          return run(settingsOperations.update_engineering_settings, {
            set: { [set.slice(0, pos)]: set.slice(pos + 1) },
            apply,
          });
        }
        return run(settingsOperations.update_engineering_settings, {
          unset: [unset],
          apply,
        });
      }
      if (apply)
        return invalid("config", "Use --apply only with --set or --unset.");
      return run(settingsOperations.inspect_engineering_settings, {
        key: get,
        workspace,
      });
    },
  });
  registerProjectCommands(cli, logger);
}

function registerProjectCommands(cli: CliInstance, logger: Logger) {
  for (const operation of projectOperations) {
    const command = operation.name.replaceAll("_", "-");
    cli.command(command, {
      description: operation.description,
      args: z.object({
        request: z
          .string()
          .describe("Inline JSON, a JSON file path or - for stdin"),
      }),
      run: ({ args }) =>
        withCommandCancellation((signal) =>
          logCliCommand(logger, command, async () => {
            const request = await parseCliJsonInput(
              args.request,
              operation.name,
              signal,
            );
            if (!request.ok) return request.error;
            const result = await executeEngineering(
              operation,
              request.value,
              signal,
            );
            if (
              operation.name === "evaluate_requirement_coverage" &&
              result.ok &&
              failedReview.safeParse(result.value).success
            )
              process.exitCode ||= 1;
            return result.ok
              ? result.value
              : projectAnalysisError(result.error);
          }),
        ),
    });
  }
}

const failedReview = z.object({
  review: z.object({ passed: z.literal(false) }),
});

function recoverConfig(logger: Logger, apply: boolean) {
  return logCliCommand(logger, "config", async () => {
    try {
      return await recoverSettings(apply);
    } catch (cause) {
      return projectAnalysisError(
        new AnalysisInputError("config", {
          cause,
          userMessage:
            cause instanceof Error ? cause.message : "Cannot recover settings.",
        }),
      );
    }
  });
}
