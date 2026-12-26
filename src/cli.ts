import { Cli, z } from "incur";

import {
  createCliResultOutput,
  streamCliCommandResults,
} from "./cli/cliResultOutput.js";
import type { CliResultOutput } from "./cli/cliResultOutput.js";
import { registerGuidedWorkflowCommands } from "./cli/guidedWorkflowCommands.js";
import { registerInventionCommandFamily } from "./cli/inventionCommandFamily.js";
import { presentOmittableDefaults } from "./cli/omittableDefaults.js";
import { registerTorrentCommands } from "./cli/torrentCommands.js";
import type { CliInstance } from "./cli/types.js";
import {
  cliCompletionShell,
  normalizeCliArguments,
} from "./cliBuiltinArguments.js";
import {
  cliConfigurationError,
  parseCliOutputArguments,
  renderCliOutputArgumentError,
  renderEmptyFilteredCliOutput,
  renderVersionReport,
} from "./cliOutput.js";
import { parseLogLevel } from "./config/processStart.js";
import { PRODUCT_IDENTITY } from "./identity.js";
import { createLogger } from "./logger.js";

export const createCli = (resultOutput?: CliResultOutput): CliInstance => {
  const level = parseLogLevel(process.env.IA_LOG_LEVEL ?? "silent");
  const logger = createLogger("cli", level.ok ? level.value : "silent");
  const timedCli = Cli.create(PRODUCT_IDENTITY.cliBinary, {
    package: PRODUCT_IDENTITY.packageName,
    version: PRODUCT_IDENTITY.packageVersion,
    description:
      "Plan, build, and verify inventions from your terminal or agent.",
    globals: z.object({
      timings: z
        .boolean()
        .default(false)
        .describe("Write measured command timing to stderr."),
    }),
    mcp: {
      command: PRODUCT_IDENTITY.mcpCommand,
      instructions: "Choose the invention workflow that fits the user's goal.",
      // The standalone MCP server owns its tool contracts.
      tools: { exclude: ["*"] },
    },
    sync: false,
    update: {
      check: () => undefined,
      install: () => {
        throw new Error("Update IA using your package manager.");
      },
    },
  });

  timedCli.use(async (context, next) => {
    if (!context.globals.timings) return next();
    const started = performance.now();
    try {
      await next();
    } finally {
      process.stderr.write(
        `${JSON.stringify({ ia_timings: { version: 1, command_ms: Math.round(performance.now() - started) } })}\n`,
      );
    }
  });

  // Incur owns timing middleware. Command registrars do not read globals.
  const cli = timedCli as unknown as CliInstance;
  registerInventionCommandFamily(cli, logger);
  registerGuidedWorkflowCommands(cli, logger);
  registerTorrentCommands(cli, logger);
  presentOmittableDefaults(cli);
  if (resultOutput !== undefined) streamCliCommandResults(cli, resultOutput);
  return cli;
};

const SIGPIPE_EXIT_STATUS = 141;

const isBrokenPipe = (cause: unknown): boolean =>
  cause instanceof Error && "code" in cause && cause.code === "EPIPE";

/** Serve a one-shot command while allowing asynchronous stdout writes to drain. */
export const runCli = async (args: string[]): Promise<void> => {
  const completion = cliCompletionShell(process.env) !== undefined;
  const cliArgs = completion ? args : normalizeCliArguments(args);
  const outputOptions = parseCliOutputArguments(completion ? [] : cliArgs);
  const configurationError = cliConfigurationError(process.env);
  if (configurationError !== undefined) {
    process.stderr.write(`${configurationError}\n`);
    process.exitCode = 1;
    return;
  }

  let stdoutClosed = false;
  const closeStdout = () => {
    stdoutClosed = true;
    process.exitCode = SIGPIPE_EXIT_STATUS;
  };
  const handleStdoutError = (cause: Error) => {
    if (isBrokenPipe(cause)) closeStdout();
    else if (process.stdout.listenerCount("error") === 1) throw cause;
  };
  const writeStdout = (text: string) => {
    if (!stdoutClosed) process.stdout.write(text);
  };
  process.stdout.on("error", handleStdoutError);
  try {
    if (!outputOptions.validation.ok) {
      writeStdout(renderCliOutputArgumentError(outputOptions.validation));
      process.exitCode = 1;
      return;
    }
    const version = renderVersionReport(
      outputOptions,
      {
        packageName: PRODUCT_IDENTITY.packageName,
        packageVersion: PRODUCT_IDENTITY.packageVersion,
        versions: process.versions,
        platform: process.platform,
        architecture: process.arch,
      },
      process.stdout.isTTY === true,
    );
    if (version !== undefined) {
      writeStdout(version);
      return;
    }

    let wroteOutput = false;
    const output = completion
      ? undefined
      : createCliResultOutput(outputOptions, process.stdout);
    try {
      await createCli(output).serve(cliArgs, {
        stdout: (text) => {
          if (output?.handled) {
            if (output.failed && !stdoutClosed) process.stderr.write(text);
            return;
          }
          wroteOutput ||= text.length > 0;
          if (!output?.captureSdkOutput(text)) writeStdout(text);
        },
        exit: (status) => {
          if (!stdoutClosed) process.exitCode ||= status;
        },
      });
    } catch (cause: unknown) {
      if (wroteOutput || !(await output?.recoverFormattingFailure(cause)))
        throw cause;
      process.exitCode ||= 1;
    }
    if (!wroteOutput && !output?.handled)
      writeStdout(renderEmptyFilteredCliOutput(outputOptions) ?? "");
    await output?.finishSdkOutput(Number(process.exitCode ?? 0));
  } catch (cause: unknown) {
    if (!isBrokenPipe(cause)) throw cause;
    closeStdout();
  } finally {
    // Flush short, out-of-band responses such as --version before dropping the guard.
    if (!stdoutClosed)
      await new Promise<void>((resolve) =>
        process.stdout.write("", () => resolve()),
      );
    process.stdout.off("error", handleStdoutError);
  }
};
