import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { createInventionService } from "../composition/invention.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { reverifyInventionInputSchema } from "../domain/invention/inventionMaintenanceRequests.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { runWatchLoop } from "./inventionWatchLoop.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEFAULT_DEBOUNCE_MS = 500;

/** Signal wiring whose exit code is never set: stopping a watch is a normal exit. */
const watchHost = {
  on: (signal: "SIGINT" | "SIGTERM", listener: () => void) =>
    process.on(signal, listener),
  off: (signal: "SIGINT" | "SIGTERM", listener: () => void) =>
    process.off(signal, listener),
};

/** Register `watch-invention`, a CLI-only loop that reverifies after file changes. */
export const registerInventionWatchCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.watchInvention, {
    description:
      "Watch a workspace and run reverify_invention after each debounced change, printing one JSON status line per run",
    args: z.object({ workspace: z.string().describe("Workspace directory") }),
    options: z.object({
      debounceMs: cliDecimalField(
        z.int().min(0).max(60_000).default(DEFAULT_DEBOUNCE_MS),
      ).describe("Quiet time before a run, in milliseconds (default 500)"),
      concurrency: cliDecimalField(
        reverifyInventionInputSchema.shape.concurrency,
      ).describe("Nodes rebuilt at once, 1 to 8 (default 1)"),
    }),
    run: ({ args, options }) =>
      withCommandCancellation(
        (signal) =>
          logCliCommand(logger, CLI_COMMANDS.watchInvention, async () => {
            const workspace = absoluteCallerPath(args.workspace);
            await runWatchLoop({
              workspace,
              debounceMs: options.debounceMs,
              concurrency: options.concurrency,
              signal,
              service: createInventionService(),
              write: (line) => process.stdout.write(`${line}\n`),
            });
            return { stopped: workspace };
          }),
        watchHost,
      ),
  });
};
