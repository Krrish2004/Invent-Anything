import {
  torrentFindResult,
  torrentDownloadResult,
} from "../contracts/engineeringOutputs.js";
import type { z } from "zod";

import {
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
  runTorrentTool,
  type TorrentTool,
} from "../application/TorrentToolCalls.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";

const registration = <Schema extends z.ZodType>(
  { title, description, inputSchema }: TorrentTool<Schema>,
  readOnlyHint: boolean,
) => ({
  title,
  description,
  inputSchema,
  outputSchema: readOnlyHint ? torrentFindResult : torrentDownloadResult,
  annotations: { readOnlyHint, destructiveHint: false, openWorldHint: true },
});

const reply = async <Schema extends z.ZodType>(
  server: EvidenceMcpServer,
  tool: TorrentTool<Schema>,
  input: z.output<Schema>,
  signal: AbortSignal,
) =>
  server.delivery.toCallToolResult(await runTorrentTool(tool, input, signal), {
    name: tool.name,
    kind: "application",
    returnsTargetContent: true,
  });

export const registerTorrentTools = (server: EvidenceMcpServer): void => {
  server.registerTool(
    TORRENT_FIND_TOOL.name,
    registration(TORRENT_FIND_TOOL, true),
    (input, context) =>
      reply(server, TORRENT_FIND_TOOL, input, context.mcpReq.signal),
  );
  server.registerTool(
    TORRENT_DOWNLOAD_TOOL.name,
    registration(TORRENT_DOWNLOAD_TOOL, false),
    (input, context) =>
      reply(server, TORRENT_DOWNLOAD_TOOL, input, context.mcpReq.signal),
  );
};
