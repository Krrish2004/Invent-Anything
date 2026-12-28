// Compare public SDK results with the embedded launcher, including lazy discovery.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const home = await mkdtemp(join(tmpdir(), "ia-research-catalog-"));
const ia = fileURLToPath(new URL("./ia.mjs", import.meta.url));
const rea = fileURLToPath(
  new URL("../research/scripts/rea.mjs", import.meta.url),
);

async function listTools(client) {
  const tools = [];
  const seen = new Set();
  let cursor;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, {
      cacheMode: "refresh",
    });
    tools.push(...page.tools);
    cursor = page.nextCursor;
    assert(!seen.has(cursor), "Repeated catalog cursor");
    seen.add(cursor);
  } while (cursor !== undefined);
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
  return tools;
}

async function catalog(args, profile) {
  const client = new Client({ name: "ia-research-parity", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [...args, "mcp"],
        cwd: home,
        env: {
          HOME: home,
          USERPROFILE: home,
          PATH: "",
          REA_MCP_TOOL_CATALOG_PROFILE: profile,
          REA_MCP_OUTPUT_SCHEMA_PROFILE: "compact",
        },
      }),
    );
    const tools = await listTools(client);
    const { prompts } = await client.listPrompts();
    const { resourceTemplates } = await client.listResourceTemplates();
    const { resources } = await client.listResources();
    const result = {
      server: client.getServerVersion(),
      capabilities: client.getServerCapabilities(),
      tools,
      prompts,
      resources,
      resourceTemplates,
    };
    if (profile === "hot-cold") {
      const name = "analyze_javascript_application";
      assert(!tools.some((tool) => tool.name === name));
      const activation = await client.callTool({
        name: "discover_tools",
        arguments: { names: [name] },
      });
      assert(!activation.isError, JSON.stringify(activation.content));
      result.activated = (await listTools(client)).find(
        (tool) => tool.name === name,
      );
      assert(result.activated);
    }
    return result;
  } finally {
    await client.close();
  }
}

try {
  for (const profile of ["full", "hot-cold"]) {
    const original = await catalog([rea], profile);
    const embedded = await catalog([ia, "research"], profile);
    for (const key of Object.keys(original)) {
      assert.deepEqual(
        embedded[key],
        original[key],
        profile + " " + key + " differs",
      );
    }
    if (profile === "full") {
      assert.equal(embedded.tools.length, 303);
      assert.equal(embedded.prompts.length, 6);
    }
    console.log(
      JSON.stringify({
        profile,
        tools: embedded.tools.length,
        prompts: embedded.prompts.length,
        templates: embedded.resourceTemplates.length,
        resources: embedded.resources.length,
        activated: embedded.activated?.name,
      }),
    );
  }
} finally {
  await rm(home, { recursive: true, force: true });
}
