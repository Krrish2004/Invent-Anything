#!/usr/bin/env node

import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";

import { analysisErrorProjectionSchema } from "../dist/contracts/errorSchemas.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(
  process.argv[2] ?? join(root, ".cache", "tool-catalog.json"),
);
const work = await mkdtemp(join(tmpdir(), "ia-catalog-"));
const client = new Client({ name: "ia-catalog-check", version: "1" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(root, "scripts", "ia.mjs"), "mcp"],
  cwd: root,
  env: {
    PATH: process.env.PATH ?? "",
    HOME: work,
    USERPROFILE: work,
    IA_CONFIG_HOME: join(work, "config"),
    IA_TOOL_HOME: join(work, "tools"),
    IA_MCP_TOOL_CATALOG_PROFILE: "full",
    IA_MCP_INPUT_SCHEMA_PROFILE: "full",
    IA_MCP_OUTPUT_SCHEMA_PROFILE: "full",
  },
});
const validator = new Ajv2020({ strict: false, validateFormats: false });
const check = (schema, label) =>
  assert.ok(
    validator.validateSchema(schema),
    `${label} schema: ${validator.errorsText()}`,
  );
try {
  await client.connect(transport);
  const tools = [];
  let cursor;
  const seen = new Set();
  do {
    const page = await client.listTools(
      cursor === undefined ? undefined : { cursor },
    );
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor !== undefined) {
      assert.ok(!seen.has(cursor), "Repeated tools/list page cursor");
      seen.add(cursor);
    }
  } while (cursor !== undefined);
  assert.ok(tools.length > 0, "MCP server advertised no tools");
  assert.equal(
    new Set(tools.map(({ name }) => name)).size,
    tools.length,
    "Duplicate MCP tool names",
  );
  for (const tool of tools) {
    check(tool.inputSchema, `${tool.name} input`);
    assert.ok(tool.outputSchema, `Missing output schema for ${tool.name}`);
    check(tool.outputSchema, `${tool.name} output`);
  }
  const errorSchema = z.toJSONSchema(analysisErrorProjectionSchema);
  check(errorSchema, "Canonical error");
  const [{ prompts }, { resources }, { resourceTemplates }] = await Promise.all(
    [
      client.listPrompts(),
      client.listResources(),
      client.listResourceTemplates(),
    ],
  );
  await mkdir(dirname(output), { recursive: true });
  await writeFile(
    output,
    JSON.stringify(
      {
        server: client.getServerVersion(),
        tools,
        prompts,
        resources,
        resource_templates: resourceTemplates,
        error_schema: errorSchema,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `Recorded ${tools.length} tools, ${prompts.length} prompts, ${resources.length + resourceTemplates.length} resource entries and the canonical error schema in ${output}.`,
  );
} finally {
  try {
    await client.close();
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
