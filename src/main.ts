import { ConfigurationError } from "./domain/configurationErrors.js";
import {
  cliCompletionShell,
  normalizeCliArguments,
  productionMcpDoctorArguments,
  splitIncurBuiltinArguments,
} from "./cliBuiltinArguments.js";

async function loadDefaults(args: readonly string[], completion: boolean) {
  try {
    const { initializeEngineeringSettings } =
      await import("./config/engineeringSettings.js");
    await initializeEngineeringSettings();
  } catch (cause) {
    const recovering = args[0] === "config" && args.includes("--recover");
    const diagnostic =
      completion ||
      args[0] === "doctor" ||
      args.length === 0 ||
      (args.length === 1 && ["--help", "-h", "--version"].includes(args[0]!));
    if (!recovering && !completion)
      process.stderr.write(
        (cause instanceof Error ? cause.message : "Cannot load IA settings.") +
          "\n",
      );
    if (!recovering && !diagnostic) {
      process.exitCode = 1;
      return false;
    }
    if (args[0] === "doctor" && !completion) process.exitCode = 1;
  }
  return true;
}

/** Send MCP stdio to the invention server before loading the CLI runtime. */
export const runEntrypoint = async (
  args = process.argv.slice(2),
): Promise<void> => {
  const completion = cliCompletionShell(process.env) !== undefined;
  if (!(await loadDefaults(args, completion))) return;
  if (
    !completion &&
    (args[0] === "specialist-admin" || args[0] === "specialist-serve")
  ) {
    try {
      const { runSpecialistAdmin } =
        await import("./invention/specialists/Server.js");
      await runSpecialistAdmin(args);
    } catch (cause) {
      process.stderr.write(
        (cause instanceof Error
          ? cause.message
          : "Specialist coordinator error.") + "\n",
      );
      process.exitCode = 1;
    }
    return;
  }
  // Incur parses --mcp before completion, where the same token is shell data.
  if (completion && args.includes("--mcp")) return;
  if (
    !completion &&
    args.length === 1 &&
    (args[0] === "mcp" || args[0] === "--mcp")
  ) {
    try {
      const { startServer } = await import("./server/createServer.js");
      startServer();
    } catch (cause) {
      process.stderr.write(
        cause instanceof ConfigurationError
          ? cause.message + "\n"
          : "Failed to start the IA MCP server.\n",
      );
      process.exitCode = 1;
    }
    return;
  }
  if (
    !completion &&
    splitIncurBuiltinArguments(normalizeCliArguments(args)).flags.has("--mcp")
  ) {
    process.stderr.write("Use 'ia mcp' to start the stdio server.\n");
    process.exitCode = 1;
    return;
  }
  const doctorArgs = completion
    ? undefined
    : productionMcpDoctorArguments(args);
  if (doctorArgs !== undefined) {
    const { runMcpDoctor } = await import("./mcpDoctor.js");
    await runMcpDoctor(doctorArgs);
    return;
  }
  const { runCli } = await import("./cli.js");
  await runCli(args);
};
