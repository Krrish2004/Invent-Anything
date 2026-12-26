import type { z } from "zod";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import { jsonValueSchema } from "../domain/jsonValue.js";
import { err, ok } from "../domain/result.js";
import {
  torrentDownload,
  torrentDownloadSchema,
  torrentFind,
  torrentFindSchema,
} from "../invention/Torrents.js";

export interface TorrentTool<Schema extends z.ZodType> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Schema;
  readonly run: (
    input: z.output<Schema>,
    signal?: AbortSignal,
  ) => Promise<Record<string, unknown>>;
}

export const TORRENT_FIND_TOOL = {
  name: "torrent_find",
  title: "Find Internet Archive torrents",
  description:
    "Search Internet Archive for items with torrent references. Returns item identifiers and matching metadata.",
  inputSchema: torrentFindSchema,
  run: torrentFind,
} as const satisfies TorrentTool<typeof torrentFindSchema>;

export const TORRENT_DOWNLOAD_TOOL = {
  name: "torrent_download",
  title: "Download Internet Archive torrent files",
  description:
    "Preview an Archive software torrent offline. Use inspect:true to fetch the file list and info_hash only. Set apply:true with expected_info_hash to fetch authorized files by HTTPS web seed and verify all pieces in a new workspace directory.",
  inputSchema: torrentDownloadSchema,
  run: torrentDownload,
} as const satisfies TorrentTool<typeof torrentDownloadSchema>;

/** Run an already validated torrent request shared by the CLI and MCP adapters. */
export const runTorrentTool = async <Schema extends z.ZodType>(
  tool: TorrentTool<Schema>,
  input: z.output<Schema>,
  signal: AbortSignal,
) => {
  try {
    return ok(jsonValueSchema.parse(await tool.run(input, signal)));
  } catch (cause: unknown) {
    return err(
      signal.aborted
        ? new AnalysisCancelledError(tool.name, { cause })
        : new AnalysisInputError(tool.name, {
            cause,
            conformsToInputContract: true,
            userMessage:
              cause instanceof Error
                ? cause.message
                : "Torrent operation failed.",
          }),
    );
  }
};
