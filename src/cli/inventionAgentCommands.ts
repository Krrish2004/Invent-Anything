import { z } from "incur";
import type { Logger } from "pino";
import type { InventionService } from "../application/invention/InventionService.js";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { logCliCommand } from "../cliLogging.js";
import { createInventionService } from "../composition/invention.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

type Outcome = ReturnType<InventionService["claim"]>;
type JsonRequestMethod = "gather" | "claim" | "publish" | "searchCatalog";

const jsonCommands = [
  [
    CLI_COMMANDS.gatherInventionKnowledge,
    "gather_invention_knowledge",
    "gather",
  ],
  [CLI_COMMANDS.claimInventionNode, "claim_invention_node", "claim"],
  [
    CLI_COMMANDS.publishInventionToCatalog,
    "publish_invention_to_catalog",
    "publish",
  ],
  [
    CLI_COMMANDS.searchInventionCatalog,
    "search_invention_catalog",
    "searchCatalog",
  ],
] as const;

const requestArgs = z.object({
  request: z
    .string()
    .describe("Inline JSON, a JSON file path, or - for standard input"),
});

const toOutput = async (
  outcome: Outcome | ReturnType<InventionService["searchCatalog"]>,
) => {
  const result = await outcome;
  return result.ok ? result.value : projectAnalysisError(result.error);
};

/** Register the four agent-collaboration invention commands over one lazily created service. */
export const registerInventionAgentCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  let service: InventionService | undefined;
  const getService = (): InventionService =>
    (service ??= createInventionService());
  const call = (
    method: JsonRequestMethod,
    value: unknown,
    signal: AbortSignal,
  ) =>
    method === "gather"
      ? getService().gather(value, signal)
      : getService()[method](value);
  const runJson = (
    name: string,
    operation: string,
    method: JsonRequestMethod,
    request: string,
  ) =>
    withCommandCancellation((signal) =>
      logCliCommand(logger, name, async () => {
        const raw = await parseCliJsonInput(request, operation, signal);
        return raw.ok ? toOutput(call(method, raw.value, signal)) : raw.error;
      }),
    );
  for (const [name, operation, method] of jsonCommands)
    cli.command(name, {
      description: `Run ${operation} from a JSON request, as the MCP tool does`,
      args: requestArgs,
      run: ({ args }) => runJson(name, operation, method, args.request),
    });
};
