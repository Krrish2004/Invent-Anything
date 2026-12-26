import { ToolCreator } from "../invention/ToolCreator.js";
import { toolCreatorInputSchema } from "../domain/invention/toolCreator.js";
import { z } from "incur";
import type { Logger } from "pino";
import type { InventionService } from "../application/invention/InventionService.js";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { logCliCommand } from "../cliLogging.js";
import { createInventionService } from "../composition/invention.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { err } from "../domain/result.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { cliDecimalField } from "./options.js";
import { inspectInventionInputSchema } from "../domain/invention/inventionRequests.js";
import type { CliInstance } from "./types.js";

type Outcome = ReturnType<InventionService["inspect"]>;
const jsonCommands = [
  [CLI_COMMANDS.proposeInventionTree, "propose_invention_tree", "propose"],
  [
    CLI_COMMANDS.recordInventionKnowledge,
    "record_invention_knowledge",
    "recordKnowledge",
  ],
  [CLI_COMMANDS.decideInventionNode, "decide_invention_node", "decide"],
  [CLI_COMMANDS.submitInventionBuild, "submit_invention_build", "submitBuild"],
] as const;

const requestArgs = z.object({
  request: z
    .string()
    .describe("Inline JSON, a JSON file path, or - for standard input"),
});

const toOutput = async (outcome: Outcome) => {
  const result = await outcome;
  return result.ok ? result.value : projectAnalysisError(result.error);
};

const startFromRequest = (
  service: InventionService,
  input: unknown,
  architectureFirst: boolean,
): Outcome => {
  if (
    !architectureFirst ||
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  )
    return service.start(input);
  if (!Object.hasOwn(input, "architecture_first"))
    return service.start({ ...input, architecture_first: true });
  if ("architecture_first" in input && input.architecture_first === false)
    return Promise.resolve(
      err(
        new AnalysisInputError(
          "start_invention",
          {
            userMessage:
              "--architecture-first conflicts with architecture_first: false in the JSON request.",
            conformsToInputContract: true,
          },
          [{ path: ["architecture_first"], reason: "invalid_value" }],
        ),
      ),
    );
  return service.start(input);
};

/** Register the five invention commands over one lazily created service. */
export const registerInventionCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  let service: InventionService | undefined;
  const getService = (): InventionService =>
    (service ??= createInventionService());
  const runJson = (
    name: string,
    operation: string,
    request: string,
    run: (input: unknown) => Outcome,
  ) =>
    withCommandCancellation((signal) =>
      logCliCommand(logger, name, async () => {
        const raw = await parseCliJsonInput(request, operation, signal);
        return raw.ok ? toOutput(run(raw.value)) : raw.error;
      }),
    );
  cli.command(CLI_COMMANDS.toolCreator, {
    description:
      "Plan, create, publish, list or run local IA tools with the tool_creator JSON request.",
    args: requestArgs,
    run: ({ args }) =>
      withCommandCancellation(async (signal) => {
        const raw = await parseCliJsonInput(
          args.request,
          "tool_creator",
          signal,
        );
        if (!raw.ok) return raw.error;
        try {
          return await new ToolCreator(getService()).execute(
            toolCreatorInputSchema.parse(raw.value),
            signal,
          );
        } catch (cause) {
          return projectAnalysisError(
            new AnalysisInputError("tool_creator", {
              userMessage:
                cause instanceof Error
                  ? cause.message
                  : "Tool operation failed.",
            }),
          );
        }
      }),
  });
  cli.command(CLI_COMMANDS.startInvention, {
    description: "Start an invention from a JSON request, as the MCP tool does",
    args: requestArgs,
    options: z.object({
      architectureFirst: z
        .boolean()
        .default(false)
        .describe("Require the architecture to be ready before building"),
    }),
    run: ({ args, options }) =>
      runJson(
        CLI_COMMANDS.startInvention,
        "start_invention",
        args.request,
        (input) =>
          startFromRequest(getService(), input, options.architectureFirst),
      ),
  });
  for (const [name, operation, method] of jsonCommands)
    cli.command(name, {
      description: `Run ${operation} from a JSON request, as the MCP tool does`,
      args: requestArgs,
      run: ({ args }) =>
        runJson(name, operation, args.request, (input) =>
          getService()[method](input),
        ),
    });
  cli.command(CLI_COMMANDS.inspectInvention, {
    description:
      "Inspect an invention in a workspace without changing it. Use --view architecture for the design snapshot, readiness and next step.",
    args: z.object({ workspace: z.string().describe("Workspace directory") }),
    options: z.object({
      view: inspectInventionInputSchema.shape.view,
      nodeId: z.string().optional().describe("Node id for --view node"),
      since: inspectInventionInputSchema.shape.since.describe(
        "Git ref for --view impact, for example main or HEAD~1",
      ),
      verifyFiles: z.boolean().default(false).describe("Re-hash built files"),
      limit: cliDecimalField(inspectInventionInputSchema.shape.limit).describe(
        "Latest events for --view history, 1 to 500 (default 50)",
      ),
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, CLI_COMMANDS.inspectInvention, () =>
        toOutput(
          getService().inspect({
            workspace: absoluteCallerPath(args.workspace),
            view: options.view,
            verify_files: options.verifyFiles,
            limit: options.limit,
            ...(options.since === undefined ? {} : { since: options.since }),
            ...(options.nodeId === undefined
              ? {}
              : { node_id: options.nodeId }),
          }),
        ),
      ),
  });
};
