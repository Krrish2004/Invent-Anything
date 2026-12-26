import { z } from "incur";
import type { Logger } from "pino";

import {
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
  runTorrentTool,
  type TorrentTool,
} from "../application/TorrentToolCalls.js";
import { CLI_COMMANDS } from "../cliCommandNames.js";
import { parseCliJsonInput } from "../cliJsonInput.js";
import { logCliCommand } from "../cliLogging.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import { analysisInputErrorFromIssues } from "../domain/inputIssueProjection.js";
import { withCommandCancellation } from "./commandCancellation.js";
import type { CliInstance } from "./types.js";

const requestArgs = z.object({
  request: z
    .string()
    .describe("Inline JSON, a JSON file path, or - for standard input"),
});

const registerTorrentCommand = <Schema extends z.ZodType>(
  cli: CliInstance,
  logger: Logger,
  command: string,
  tool: TorrentTool<Schema>,
): void => {
  cli.command(command, {
    description: tool.description,
    args: requestArgs,
    run: ({ args }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, command, async () => {
          const raw = await parseCliJsonInput(args.request, tool.name, signal);
          if (!raw.ok) return raw.error;
          const request = tool.inputSchema.safeParse(raw.value);
          if (!request.success)
            return projectAnalysisError(
              analysisInputErrorFromIssues(
                tool.name,
                request.error.issues,
                raw.value,
              ),
            );
          const result = await runTorrentTool(tool, request.data, signal);
          return result.ok ? result.value : projectAnalysisError(result.error);
        }),
      ),
  });
};

export const registerTorrentCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  registerTorrentCommand(
    cli,
    logger,
    CLI_COMMANDS.torrentFind,
    TORRENT_FIND_TOOL,
  );
  registerTorrentCommand(
    cli,
    logger,
    CLI_COMMANDS.torrentDownload,
    TORRENT_DOWNLOAD_TOOL,
  );
};
