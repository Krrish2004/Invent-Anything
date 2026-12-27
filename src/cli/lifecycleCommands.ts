import { settingsHealth } from "../config/engineeringSettings.js";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "incur";
import type { Logger } from "pino";
import {
  executable,
  lifecycleCapabilities,
  lifecycleDoctor,
  lifecycleProviders,
  lifecycleUninstall,
  lifecycleUpdate,
  type Execute,
} from "../../scripts/lifecycle.mjs";
import { CLI_COMMANDS, CLI_COMMAND_NAMES } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { projectAnalysisError } from "../domain/analysisErrorProjection.js";
import {
  readInventionConfig,
  type InventionConfig,
} from "../invention/InventionConfigFile.js";
import { runOwnedCommand } from "../process/OwnedCommand.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { runSetup } from "./interactiveSetup.js";
import type { CliInstance } from "./types.js";

const executeWithSignal =
  (signal: AbortSignal): Execute =>
  async (command, args, timeoutMs) => {
    const result = await runOwnedCommand(
      {
        command,
        arguments: args,
        runId: randomUUID(),
        expectedCommand: null,
        sweepTokenOwnedProcesses: true,
      },
      {
        timeoutMs,
        diagnosticBytes: { stdout: 128 * 1024, stderr: 32 * 1024 },
        acceptNonZeroExit: true,
      },
      { signal },
    );
    if (result.exitCode !== 0 || result.signal) {
      const message = result.stderr.text.trim() || result.stdout.text.trim();
      throw new Error(
        message ||
          `${command} exited with ${result.exitCode ?? result.signal}.`,
      );
    }
    if (
      result.outputIncomplete ||
      result.stdout.invalidUtf8 ||
      result.stdout.observedBytes > result.stdout.bytes
    )
      throw new Error(
        `${command} returned incomplete output. Inspect its status before retrying.`,
      );
    return result.stdout.text;
  };

const configuredPrograms = (config: InventionConfig) => {
  const { builder, planner, reviewer, test_runner: testRunner } = config;
  return [
    ["test_runner", testRunner?.command[0]],
    ["focused_test_runner", testRunner?.focused_command?.[0]],
    ["batch_test_runner", testRunner?.batch?.command?.[0]],
    ["builder", builder?.command?.[0] ?? builder?.preset],
    ["planner", planner?.command?.[0] ?? planner?.preset],
    ["reviewer", reviewer?.command?.[0] ?? reviewer?.preset],
  ] as const;
};

const inspectWorkspace = async (path: string) => {
  const workspace = resolve(path);
  if (!(await stat(workspace)).isDirectory())
    throw new Error(`Workspace ${workspace} is not a directory.`);
  const config = await readInventionConfig(workspace, CLI_COMMANDS.doctor);
  if (!config.ok)
    return {
      path: workspace,
      healthy: false,
      error: projectAnalysisError(config.error),
    };
  const checks = await Promise.all(
    configuredPrograms(config.value).flatMap(([role, command]) =>
      command === undefined
        ? []
        : [
            executable(command, process.env, workspace).then((path) => ({
              role,
              command,
              path,
            })),
          ],
    ),
  );
  return {
    path: workspace,
    healthy: checks.every(({ path }) => path !== null),
    checks,
  };
};

const inspectRegistry = async () => {
  const path = resolve(
    process.env.IA_TOOL_HOME ??
      join(homedir(), ".local", "share", "ia", "tools"),
  );
  try {
    const info = await stat(path);
    if (!info.isDirectory())
      return { path, status: "not_a_directory", healthy: false };
    await access(path, constants.R_OK | constants.X_OK);
    const writable = await access(path, constants.W_OK).then(
      () => true,
      () => false,
    );
    return {
      path,
      status: writable ? "readable_and_writable" : "read_only",
      healthy: true,
    };
  } catch (error) {
    const missing =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT";
    return {
      path,
      status: missing ? "absent" : "unreadable",
      healthy: missing,
    };
  }
};

const applyOption = z
  .boolean()
  .default(false)
  .describe("Apply the planned changes.");

type Logged = <T>(
  name: string,
  action: (execute: Execute, signal: AbortSignal) => Promise<T>,
) => ReturnType<typeof logCliCommand<T>>;

const registerDiagnostics = (cli: CliInstance, logged: Logged) => {
  cli.command(CLI_COMMANDS.doctor, {
    description:
      "Diagnose the IA installation, local dependencies, and optional MCP and workspace health.",
    options: z.object({
      workspace: z.string().optional(),
      checkMcp: z
        .boolean()
        .default(false)
        .describe("Launch IA and REA stdio doctors."),
    }),
    run: ({ options }) =>
      logged(CLI_COMMANDS.doctor, async (execute) => {
        const [doctor, workspace, toolRegistry, settings] = await Promise.all([
          lifecycleDoctor(execute, options),
          options.workspace === undefined
            ? null
            : inspectWorkspace(options.workspace),
          inspectRegistry(),
          settingsHealth(),
        ]);
        return {
          ...doctor,
          settings,
          healthy:
            settings.healthy &&
            doctor.healthy &&
            (workspace?.healthy ?? true) &&
            toolRegistry.healthy,
          workspace,
          tool_registry: toolRegistry,
        };
      }),
  });

  cli.command(CLI_COMMANDS.providers, {
    description: "Discover local REA and optional execution providers.",
    run: () => logged(CLI_COMMANDS.providers, lifecycleProviders),
  });

  cli.command(CLI_COMMANDS.capabilities, {
    description:
      "List available IA commands, installation routes and client registration modes.",
    run: () =>
      logged(CLI_COMMANDS.capabilities, async () => ({
        ...lifecycleCapabilities(),
        cli_commands: CLI_COMMAND_NAMES,
      })),
  });
};

export const registerLifecycleCommands = (
  cli: CliInstance,
  logger: Logger,
): void => {
  const logged: Logged = (name, action) =>
    withCommandCancellation((signal) =>
      logCliCommand(logger, name, async () => {
        try {
          return await action(executeWithSignal(signal), signal);
        } catch (cause) {
          throw new AnalysisInputError(name, {
            userMessage: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }),
    );

  registerDiagnostics(cli, logged);
  cli.command(CLI_COMMANDS.setup, {
    description:
      "Preview or apply IA and REA installation and client registration.",
    options: z.object({
      hosts: z
        .enum(["auto", "both", "codex", "claude", "cursor", "none"])
        .default("auto"),
      clients: z
        .string()
        .optional()
        .describe(
          "Comma-separated client IDs from ia capabilities. Overrides --hosts.",
        ),
      apply: applyOption,
      interactive: z
        .boolean()
        .default(false)
        .describe("Show the setup plan and ask before applying it."),
      local: z
        .boolean()
        .default(false)
        .describe("Install IA from this source checkout."),
      path: z
        .boolean()
        .default(true)
        .describe(
          "Update the shell PATH for source installs. Use --no-path to skip.",
        ),
    }),
    run: ({ options }) =>
      logged(CLI_COMMANDS.setup, (execute, signal) =>
        runSetup({ ...options, noPath: !options.path }, execute, signal),
      ),
  });

  cli.command(CLI_COMMANDS.update, {
    description:
      "Preview or apply an update or reactivate a retained source release.",
    options: z.object({
      apply: applyOption,
      version: z
        .string()
        .optional()
        .describe("Exact version for a global npm installation."),
      archive: z
        .string()
        .optional()
        .describe("Local IA .tgz archive for a global npm installation."),
      rollback: z
        .string()
        .optional()
        .describe("Retained source release ID from ia doctor."),
    }),
    run: ({ options }) =>
      logged(CLI_COMMANDS.update, (execute) =>
        lifecycleUpdate(options, execute),
      ),
  });

  cli.command(CLI_COMMANDS.uninstall, {
    description: "Preview or remove owned IA installation and client entries.",
    options: z.object({ apply: applyOption }),
    run: ({ options }) =>
      logged(CLI_COMMANDS.uninstall, (execute) =>
        lifecycleUninstall(options, execute),
      ),
  });
};
