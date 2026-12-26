import { ToolRegistry } from "./invention/ToolRegistry.js";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fileURLToPath } from "node:url";

import { INVENTION_TOOL_CONTRACTS } from "./contracts/invention/inventionToolContracts.js";
import {
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
} from "./application/TorrentToolCalls.js";
import { PROMPT_CONTRACTS } from "./contracts/promptContracts.js";
import { GUIDED_WORKFLOWS_TOOL_CONTRACT } from "./contracts/guidedWorkflowToolContract.js";
import { PRODUCT_IDENTITY } from "./identity.js";

const USAGE = "Usage: ia mcp doctor [--json | --format json]";
const TIMEOUT_MS = 10_000;
const SERVER_SETTINGS = [
  "IA_TOOL_HOME",
  "HOME",
  "USERPROFILE",
  "IA_MCP_INPUT_SCHEMA_PROFILE",
  "IA_MCP_OUTPUT_SCHEMA_PROFILE",
  "IA_MCP_MAX_INPUT_ELEMENTS",
  "IA_MCP_MAX_RESPONSE_BYTES",
] as const;

const compareInventory = (
  contracts: readonly { name: string }[],
  advertised: readonly { name: string }[],
) => {
  const expected = new Set(contracts.map(({ name }) => name));
  const observed = new Set(advertised.map(({ name }) => name));
  return {
    expected: contracts.length,
    observed: advertised.length,
    ok:
      advertised.length === contracts.length &&
      observed.size === contracts.length &&
      expected.size === contracts.length &&
      [...expected].every((name) => observed.has(name)),
  };
};

/** Smoke-test the package's actual stdio launch path and discovery catalogs. */
const inspectStdioServer = async () => {
  const env: Record<string, string> = {};
  for (const setting of SERVER_SETTINGS) {
    const value = process.env[setting];
    if (value !== undefined) env[setting] = value;
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../scripts/ia.mjs", import.meta.url)), "mcp"],
    env,
  });
  const client = new Client({
    name: "ia-mcp-doctor",
    version: PRODUCT_IDENTITY.packageVersion,
  });
  type Inventory = ReturnType<typeof compareInventory>;
  let tools: Inventory | null = null;
  let prompts: Inventory | null = null;
  let server: { name: string; version: string } | null = null;
  const errors: string[] = [];
  const options = {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    timeout: TIMEOUT_MS,
  };
  try {
    await client.connect(transport, options);
    const identity = client.getServerVersion();
    if (identity !== undefined)
      server = { name: identity.name, version: identity.version };
    if (
      server?.name !== PRODUCT_IDENTITY.mcpServerKey ||
      server.version !== PRODUCT_IDENTITY.packageVersion
    )
      errors.push("The server identity does not match this IA package.");
    const [toolListing, promptListing] = await Promise.allSettled([
      client.listTools(undefined, options),
      client.listPrompts(undefined, options),
    ]);
    if (toolListing.status === "fulfilled") {
      tools = compareInventory(
        [
          ...INVENTION_TOOL_CONTRACTS,
          { name: "tool_creator" },
          GUIDED_WORKFLOWS_TOOL_CONTRACT,
          TORRENT_FIND_TOOL,
          TORRENT_DOWNLOAD_TOOL,
          ...(await new ToolRegistry().list(errors)).map((r) => ({
            name: "ia_" + r.id,
          })),
        ],
        toolListing.value.tools,
      );
      if (!tools.ok)
        errors.push("The advertised tools differ from the IA tool catalog.");
    } else {
      errors.push("The server did not return its tool catalog.");
    }
    if (promptListing.status === "fulfilled") {
      prompts = compareInventory(PROMPT_CONTRACTS, promptListing.value.prompts);
      if (!prompts.ok)
        errors.push(
          "The advertised prompts differ from the IA prompt catalog.",
        );
    } else {
      errors.push("The server did not return its prompt catalog.");
    }
  } catch {
    errors.push(
      "Could not initialize the IA stdio server. Check the launcher's stderr and IA MCP settings.",
    );
  } finally {
    try {
      await client.close();
    } catch {
      errors.push("Could not close the MCP client.");
    }
    // A failed connection can leave the child with the transport only.
    try {
      await transport.close();
    } catch {
      errors.push("Could not close the MCP server process.");
    }
  }

  return { ok: errors.length === 0, server, tools, prompts, errors };
};

export const runMcpDoctor = async (args: readonly string[]): Promise<void> => {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(
      `${USAGE}\nCheck the IA stdio server and its advertised tools and prompts.\n`,
    );
    return;
  }
  const json =
    (args.length === 1 && args[0] === "--json") ||
    (args.length === 2 && args[0] === "--format" && args[1] === "json");
  if (args.length > 0 && !json) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 1;
    return;
  }

  const report = await inspectStdioServer();
  const { ok, server, tools, prompts, errors } = report;
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else if (ok && server !== null && tools !== null && prompts !== null)
    process.stdout.write(
      `IA MCP ${server.version} advertises ${tools.observed} tools and ${prompts.observed} prompts.\n`,
    );
  else process.stderr.write(`${errors.join("\n")}\n`);
  if (!ok) process.exitCode = 1;
};
