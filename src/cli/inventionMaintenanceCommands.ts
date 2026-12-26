import { z } from "incur";
import type { Logger } from "pino";
import type { InventionProgressEvent } from "../domain/invention/inventionProgressEvents.js";
import type { InventionService } from "../application/invention/InventionService.js";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { logCliCommand } from "../cliLogging.js";
import { createInventionService } from "../composition/invention.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

const jsonCommands = [
  [CLI_COMMANDS.extendInventionTree, "extend_invention_tree", "extend"],
  [CLI_COMMANDS.reverifyInvention, "reverify_invention", "reverify"],
  [CLI_COMMANDS.surveyInventionTests, "survey_invention_tests", "survey"],
  [CLI_COMMANDS.verifyInvention, "verify_invention", "verify"],
  [CLI_COMMANDS.adoptInvention, "adopt_invention", "adopt"],
  [CLI_COMMANDS.configureInvention, "configure_invention", "configure"],
  [CLI_COMMANDS.tidyInventionTree, "tidy_invention_tree", "tidy"],
  [CLI_COMMANDS.dispatchInvention, "dispatch_invention", "dispatch"],
  [CLI_COMMANDS.planInvention, "plan_invention", "plan"],
  [CLI_COMMANDS.hardenInvention, "harden_invention", "harden"],
  [CLI_COMMANDS.repairInvention, "repair_invention", "repair"],
] as const;

type MaintenanceMethod = (typeof jsonCommands)[number][2];

const requestArgs = z.object({
  request: z
    .string()
    .describe("Inline JSON, a JSON file path, or - for standard input"),
});

const progressOptions = z.object({
  progress: z
    .boolean()
    .default(false)
    .describe("Write progress events as JSON lines to stderr"),
});
const progressMethods: ReadonlySet<MaintenanceMethod> = new Set([
  "adopt",
  "reverify",
  "survey",
  "dispatch",
  "plan",
  "harden",
  "repair",
]);

/** Writes each progress event as one JSON line to stderr. */
const writeProgress = (event: InventionProgressEvent): void => {
  process.stderr.write(`${JSON.stringify(event)}\n`);
};

/** A verify result that found problems is still a result, but the command must fail. */
const failedVerification = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  "verification" in value &&
  typeof value.verification === "object" &&
  value.verification !== null &&
  "ok" in value.verification &&
  value.verification.ok === false;

/** Register the invention maintenance commands over a lazily created service. */
export const registerInventionMaintenanceCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  let service: InventionService | undefined;
  let reporting: InventionService | undefined;
  const getService = (progress: boolean): InventionService =>
    progress
      ? (reporting ??= createInventionService(process.env, {
          progress: writeProgress,
        }))
      : (service ??= createInventionService());
  const run = async (
    method: MaintenanceMethod,
    value: unknown,
    signal: AbortSignal,
    progress: boolean,
  ) => {
    const result = await getService(progress)[method](value, signal);
    return result.ok ? result.value : projectAnalysisError(result.error);
  };
  const runJson = (
    [name, operation, method]: readonly [string, string, MaintenanceMethod],
    request: string,
    progress: boolean,
  ) =>
    withCommandCancellation((signal) =>
      logCliCommand(logger, name, async () => {
        const raw = await parseCliJsonInput(request, operation, signal);
        const output = raw.ok
          ? await run(method, raw.value, signal, progress)
          : raw.error;
        if (method === "verify" && failedVerification(output))
          process.exitCode ||= 1;
        return output;
      }),
    );
  for (const [name, operation, method] of jsonCommands)
    cli.command(name, {
      description: `Run ${operation} from a JSON request, as the MCP tool does`,
      args: requestArgs,
      ...(progressMethods.has(method) && { options: progressOptions }),
      run: ({ args, options }) =>
        runJson(
          [name, operation, method],
          args.request,
          (options as { progress?: boolean } | undefined)?.progress === true,
        ),
    });
};
