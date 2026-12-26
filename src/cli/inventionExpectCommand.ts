import { z } from "incur";
import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { createExpectation } from "../domain/invention/inventionExpect.js";
import { absoluteCallerPath } from "../filesystem/callerPath.js";
import { runExpecting } from "../invention/InventionExpectRun.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { cliDecimalField } from "./options.js";
import type { CliInstance } from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 3_600_000;

/**
 * Incur rejects `--` and parses the wrapped program's own flags (`node -e`), so
 * everything after `--` in an `invention-expect` call becomes one
 * `--command-json` option before parsing. Other calls pass through unchanged.
 */
export const expandInventionExpectArguments = (
  argv: readonly string[],
): readonly string[] => {
  const name = argv.indexOf(CLI_COMMANDS.inventionExpect);
  const separator = name < 0 ? -1 : argv.indexOf("--", name);
  if (separator < 0) return argv;
  return [
    ...argv.slice(0, separator),
    "--command-json",
    JSON.stringify(argv.slice(separator + 1)),
  ];
};

const parseCommand = (json: string | undefined): readonly string[] => {
  const parsed: unknown = json === undefined ? [] : JSON.parse(json);
  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every((item) => typeof item === "string")
  )
    throw new Error("Give a command after --.");
  return parsed as string[];
};

/** Register `invention-expect`, a CLI-only wrapper for programs that never exit on their own. */
export const registerInventionExpectCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionExpect, {
    description:
      "Run a command (no shell) until its combined output matches a regular expression or the timeout passes. A match exits 0 and stops the whole process group; a timeout or an early exit without a match exits 1. Prints one JSON status line. Usage: invention-expect --pattern <re> --timeout-ms <n> -- <command...>",
    args: z.object({}),
    options: z.object({
      commandJson: z
        .string()
        .optional()
        .describe(
          "The command as a JSON array of strings; the text after -- is converted to this before parsing",
        ),
      pattern: z.string().min(1).describe("Regular expression (u flag)"),
      timeoutMs: cliDecimalField(
        z.int().min(1).max(MAX_TIMEOUT_MS).default(DEFAULT_TIMEOUT_MS),
      ).describe("Time to wait for a match, in milliseconds (default 60000)"),
      cwd: z.string().optional().describe("Working directory (default: .)"),
    }),
    run: ({ options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inventionExpect, async () => {
          const invalid = createExpectation(options.pattern);
          if (!invalid.ok) throw new Error(invalid.error);
          const command = parseCommand(options.commandJson);
          const run = await runExpecting(command, {
            pattern: options.pattern,
            timeoutMs: options.timeoutMs,
            cwd: absoluteCallerPath(options.cwd ?? "."),
            signal,
          });
          if (!run.matched) process.exitCode ||= 1;
          return {
            matched: run.matched,
            timed_out: run.timedOut,
            exit_code: run.exitCode,
            tail: run.tail,
          };
        }),
      ),
  });
  const serve = cli.serve.bind(cli);
  cli.serve = (argv = process.argv.slice(2), options) =>
    serve([...expandInventionExpectArguments(argv)], options);
};
