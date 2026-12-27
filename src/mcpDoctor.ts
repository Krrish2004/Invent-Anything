import { ToolRegistry } from "./invention/ToolRegistry.js";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fileURLToPath } from "node:url";

import { INVENTION_TOOL_CONTRACTS } from "./contracts/invention/inventionToolContracts.js";
import {
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
} from "./application/TorrentToolCalls.js";
import { DISCOVER_TOOLS, HOT_TOOL_NAMES } from "./catalogDiscovery.js";
import {
  allowsIaTool,
  resolveIaMcpCatalog,
  scopedIaPrompts,
} from "./config/iaMcpCatalog.js";
import {
  mcpPhaseBudgetRecovery,
  type McpPhaseBudget,
  type McpStartupBudgets,
} from "./config/mcpStartupBudgets.js";
import { ENGINEERING_INSTRUCTIONS } from "./contracts/engineeringInstructions.js";
import { ENGINEERING_TOOLS } from "./server/registerEngineeringTools.js";
import { IA_RESOURCE_TEMPLATES } from "./server/iaProjectResources.js";
import { GUIDED_WORKFLOWS_TOOL_CONTRACT } from "./contracts/guidedWorkflowToolContract.js";
import { ConfigurationError } from "./domain/configurationErrors.js";
import { PRODUCT_IDENTITY } from "./identity.js";

const USAGE = "Usage: ia mcp doctor [--json | --format json]";
const SERVER_SETTINGS = [
  "IA_TOOL_HOME",
  "IA_SPECIALIST_SESSION_FILE",
  "IA_CONFIG_HOME",
  "HOME",
  "USERPROFILE",
  "IA_MCP_INPUT_SCHEMA_PROFILE",
  "IA_MCP_OUTPUT_SCHEMA_PROFILE",
  "IA_MCP_MAX_INPUT_ELEMENTS",
  "IA_MCP_MAX_RESPONSE_BYTES",
  "IA_MCP_TOOL_CATALOG_PROFILE",
  "IA_MCP_TOOL_FAMILIES",
  "IA_MCP_TOOLS_LIST_PAGE_BYTES",
  "IA_MCP_INITIALIZE_BUDGET_MS",
  "IA_MCP_TOOLS_LIST_BUDGET_MS",
  "IA_MCP_FIRST_CATALOG_BUDGET_MS",
  "IA_MCP_DOCTOR_DEADLINE_MS",
  "XDG_CONFIG_HOME",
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

type Phase = "initialize" | "tools_list" | "first_catalog" | "doctor";
const elapsed = (start: number) =>
  Math.round((performance.now() - start) * 100) / 100;

class DoctorDeadlineError extends Error {
  constructor(budget: McpPhaseBudget, cause?: unknown) {
    super(mcpPhaseBudgetRecovery(budget), { cause });
  }
}

const doctorRequest =
  (budgets: McpStartupBudgets, start: number) =>
  async <T>(
    requested: McpPhaseBudget,
    phaseStart: number,
    task: (options: { signal: AbortSignal; timeout: number }) => Promise<T>,
  ): Promise<T> => {
    const bounds = [
      { budget: requested, deadline: phaseStart + requested.milliseconds },
      { budget: budgets.doctor, deadline: start + budgets.doctor.milliseconds },
    ];
    if (requested !== budgets.doctor)
      bounds.push({
        budget: budgets.firstCatalog,
        deadline: start + budgets.firstCatalog.milliseconds,
      });
    const tightest = bounds.reduce((left, right) =>
      left.deadline <= right.deadline ? left : right,
    );
    const remaining = tightest.deadline - performance.now();
    if (remaining <= 0) throw new DoctorDeadlineError(tightest.budget);
    const timeout = Math.ceil(remaining);
    const signal = AbortSignal.timeout(timeout);
    try {
      const value = await task({ signal, timeout });
      if (performance.now() <= tightest.deadline) return value;
    } catch (cause) {
      if (!signal.aborted && performance.now() < tightest.deadline) throw cause;
      throw new DoctorDeadlineError(tightest.budget, cause);
    }
    throw new DoctorDeadlineError(tightest.budget);
  };

const openStdioProbe = () => {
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
  return { client, transport };
};

const closeStdioProbe = async (
  { client, transport }: ReturnType<typeof openStdioProbe>,
  errors: string[],
): Promise<void> => {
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
};

/** Smoke-test the package's actual stdio launch path and discovery catalogs. */
const inspectStdioServer = async () => {
  type Inventory = ReturnType<typeof compareInventory>;
  const start = performance.now();
  const observations: Partial<Record<Phase, number>> = {};
  let tools: Inventory | null = null;
  let prompts: Inventory | null = null;
  let resources: Inventory | null = null;
  let server: { name: string; version: string } | null = null;
  let selected: ReturnType<typeof resolveIaMcpCatalog> | undefined;
  const errors: string[] = [];
  let probe: ReturnType<typeof openStdioProbe> | undefined;
  try {
    const catalog = resolveIaMcpCatalog(process.env);
    selected = catalog;
    const { budgets, families, profile } = catalog;
    probe = openStdioProbe();
    const { client, transport } = probe;
    const run = doctorRequest(budgets, start);

    const initializeStart = performance.now();
    try {
      await run(budgets.initialize, initializeStart, (options) =>
        client.connect(transport, options),
      );
    } finally {
      observations.initialize = elapsed(initializeStart);
    }
    const identity = client.getServerVersion();
    if (identity !== undefined)
      server = { name: identity.name, version: identity.version };
    if (
      server?.name !== PRODUCT_IDENTITY.mcpServerKey ||
      server.version !== PRODUCT_IDENTITY.packageVersion
    )
      errors.push("The server identity does not match this IA package.");
    if (client.getInstructions() !== ENGINEERING_INSTRUCTIONS)
      errors.push(
        "The server did not advertise the installed engineering instructions.",
      );

    const listStart = performance.now();
    let listing;
    try {
      listing = await run(budgets.toolsList, listStart, (options) =>
        client.listTools(undefined, options),
      );
    } finally {
      observations.tools_list = elapsed(listStart);
      observations.first_catalog = elapsed(start);
    }
    const registryNames = allowsIaTool(families, "tool_creator")
      ? (await new ToolRegistry().list(errors)).map(({ id }) => ({
          name: "ia_" + id,
        }))
      : [];
    const expected = [
      ...INVENTION_TOOL_CONTRACTS,
      ...ENGINEERING_TOOLS,
      { name: "tool_creator" },
      GUIDED_WORKFLOWS_TOOL_CONTRACT,
      TORRENT_FIND_TOOL,
      TORRENT_DOWNLOAD_TOOL,
      ...registryNames,
    ].filter(({ name }) => allowsIaTool(families, name));
    const initial =
      profile === "full"
        ? expected
        : [
            ...expected.filter(({ name }) => HOT_TOOL_NAMES.has(name)),
            DISCOVER_TOOLS,
          ];
    tools = compareInventory(initial, listing.tools);
    if (!tools.ok)
      errors.push(
        "The advertised tools differ from the configured IA tool catalog.",
      );

    const [promptListing, resourceListing] = await run(
      budgets.doctor,
      start,
      (options) =>
        Promise.allSettled([
          client.listPrompts(undefined, options),
          client.listResourceTemplates(undefined, options),
        ]),
    );
    if (promptListing.status === "fulfilled") {
      prompts = compareInventory(
        scopedIaPrompts(families),
        promptListing.value.prompts,
      );
      if (!prompts.ok)
        errors.push(
          "The advertised prompts differ from the configured IA prompt catalog.",
        );
    } else errors.push("The server did not return its prompt catalog.");
    if (resourceListing.status === "fulfilled") {
      resources = compareInventory(
        IA_RESOURCE_TEMPLATES,
        resourceListing.value.resourceTemplates,
      );
      if (!resources.ok)
        errors.push(
          "The advertised resource templates differ from the IA catalog.",
        );
    } else errors.push("The server did not return its resource templates.");

    const sample = [...registryNames, ...expected].find(
      ({ name }) => !HOT_TOOL_NAMES.has(name),
    );
    if (profile === "hot-cold" && sample !== undefined) {
      const discovered = await run(budgets.doctor, start, (options) =>
        client.callTool(
          { name: DISCOVER_TOOLS.name, arguments: { names: [sample.name] } },
          options,
        ),
      );
      const refreshed = await run(budgets.doctor, start, (options) =>
        client.listTools(undefined, { ...options, cacheMode: "refresh" }),
      );
      if (
        discovered.isError ||
        !compareInventory([...initial, sample], refreshed.tools).ok
      )
        errors.push(
          "The cold tool did not appear after discovery and tools/list refresh.",
        );
    }
  } catch (cause) {
    errors.push(
      cause instanceof DoctorDeadlineError ||
        cause instanceof ConfigurationError
        ? cause.message
        : "Could not complete the IA stdio probe. Check the launcher's stderr and IA MCP settings.",
    );
  } finally {
    if (probe !== undefined) await closeStdioProbe(probe, errors);
  }
  observations.doctor = elapsed(start);
  return {
    ok: errors.length === 0,
    server,
    tools,
    prompts,
    resources,
    errors,
    profile: selected?.profile ?? null,
    timings_ms: observations,
    budgets: selected?.budgets ?? null,
  };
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
  const { ok, server, tools, prompts, errors, timings_ms } = report;
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else if (ok && server !== null && tools !== null && prompts !== null)
    process.stdout.write(
      `IA MCP ${server.version} advertises ${tools.observed} tools and ${prompts.observed} prompts. Initialize: ${timings_ms.initialize} ms, tools/list: ${timings_ms.tools_list} ms, first catalog: ${timings_ms.first_catalog} ms.\n`,
    );
  else process.stderr.write(`${errors.join("\n")}\n`);
  if (!ok) process.exitCode = 1;
};
