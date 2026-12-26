import { ConfigurationError } from "./domain/configurationErrors.js";
import {
  cliCompletionShell,
  normalizeCliArguments,
  productionMcpDoctorArguments,
  splitIncurBuiltinArguments,
} from "./cliBuiltinArguments.js";

/** Send MCP stdio to the invention server before loading the CLI runtime. */
export const runEntrypoint = async (
  args = process.argv.slice(2),
): Promise<void> => {
  const completion = cliCompletionShell(process.env) !== undefined;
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
