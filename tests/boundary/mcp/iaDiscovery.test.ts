import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { z } from "zod";
import { bundleOperations } from "../../../src/application/project/ProjectBundles.js";
import { createEvidence } from "../../../src/domain/evidence.js";
import {
  createImmutableEvidenceBundle,
  serializeEvidenceBundle,
} from "../../../src/domain/evidenceBundle.js";
import { createInventionService } from "../../../src/composition/invention.js";
import { PROMPT_CONTRACTS } from "../../../src/contracts/promptContracts.js";
import { EvidenceMcpServer } from "../../../src/server/EvidenceMcpServer.js";
import {
  iaPromptArgumentsSchema,
  registerIaProjectResources,
} from "../../../src/server/iaProjectResources.js";
import { ToolResultDelivery } from "../../../src/server/ToolResultDelivery.js";

const connect = async (server: EvidenceMcpServer) => {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
};

const toolInput = z.strictObject({ value: z.string() });
const addTool = (server: EvidenceMcpServer, name: string) =>
  server.registerTool(
    name,
    { inputSchema: toolInput, description: "Selected operation. ".repeat(40) },
    ({ value }) => ({ content: [{ type: "text", text: value }] }),
  );
const listing = async (client: Client) =>
  (await client.listTools(undefined, { cacheMode: "refresh" })).tools;

test("hot-cold discovery respects families and tracks current and restarted tools", async () => {
  const makeServer = () =>
    new EvidenceMcpServer(
      { name: "ia", version: "0" },
      { toolsListPageBytes: 4096 },
      undefined,
      new ToolResultDelivery(1024 * 1024),
      undefined,
      "full",
      undefined,
      new Set(["tool-creator"]),
    );
  const server = makeServer();
  addTool(server, "ia_installed");
  addTool(server, "torrent_find");
  server.enableProgressiveCatalog();
  const client = await connect(server);
  try {
    expect((await listing(client)).map(({ name }) => name)).toEqual([
      "discover_tools",
    ]);
    const denied = await client.callTool({
      name: "discover_tools",
      arguments: { names: ["ia_installed", "torrent_find"] },
    });
    expect(denied.isError).toBe(true);
    expect((await listing(client)).map(({ name }) => name)).toEqual([
      "discover_tools",
    ]);
    const discovered = await client.callTool({
      name: "discover_tools",
      arguments: { query: "installed", limit: 1 },
    });
    expect(discovered.structuredContent).toMatchObject({
      tools: [{ name: "ia_installed" }],
    });
    const activated = (await listing(client)).find(
      ({ name }) => name === "ia_installed",
    );
    expect(activated?.inputSchema).toMatchObject({ required: ["value"] });
    expect(
      (
        await client.callTool({
          name: "ia_installed",
          arguments: { value: "kept" },
        })
      ).content,
    ).toEqual([{ type: "text", text: "kept" }]);

    addTool(server, "ia_published");
    expect((await listing(client)).map(({ name }) => name)).toContain(
      "ia_published",
    );
    const published = await client.callTool({
      name: "discover_tools",
      arguments: { names: ["ia_published"] },
    });
    expect(published.structuredContent).toMatchObject({
      tools: [{ name: "ia_published" }],
    });
    const first = await client.callTool({
      name: "discover_tools",
      arguments: { limit: 1 },
    });
    expect(first.structuredContent).toMatchObject({
      next_offset: 1,
      total_matches: 2,
    });
    const second = await client.callTool({
      name: "discover_tools",
      arguments: { offset: 1, limit: 1 },
    });
    expect(second.structuredContent).toMatchObject({
      next_offset: null,
      tools: [{ name: "ia_published" }],
    });
  } finally {
    await client.close();
    await server.close();
  }

  const restarted = makeServer();
  addTool(restarted, "ia_published");
  restarted.enableProgressiveCatalog();
  const reconnected = await connect(restarted);
  try {
    expect((await listing(reconnected)).map(({ name }) => name)).toEqual([
      "discover_tools",
    ]);
    await reconnected.callTool({
      name: "discover_tools",
      arguments: { names: ["ia_published"] },
    });
    expect((await listing(reconnected)).map(({ name }) => name)).toContain(
      "ia_published",
    );
  } finally {
    await reconnected.close();
    await restarted.close();
  }
});

test("client aggregates bounded tools/list pages", async () => {
  const server = new EvidenceMcpServer(
    { name: "ia", version: "0" },
    { toolsListPageBytes: 1500 },
    undefined,
    new ToolResultDelivery(1024 * 1024),
    undefined,
    "off",
  );
  for (const name of ["ia_one", "ia_two", "ia_three"]) addTool(server, name);
  const client = await connect(server);
  try {
    expect((await listing(client)).map(({ name }) => name)).toEqual([
      "ia_one",
      "ia_two",
      "ia_three",
    ]);
    await expect(client.listTools({ cursor: "stale" })).rejects.toThrow(
      /invalid or stale/,
    );
  } finally {
    await client.close();
    await server.close();
  }
});

test("resources and prompt completions require the caller's project scope", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "ia scoped # "));
  const unexpectedWorkspace = await mkdtemp(join(tmpdir(), "ia unselected "));
  const server = new EvidenceMcpServer(
    { name: "ia", version: "0" },
    { capabilities: { resources: {}, prompts: {}, completions: {} } },
    undefined,
    new ToolResultDelivery(1024 * 1024),
  );
  registerIaProjectResources(server);
  const prompt = PROMPT_CONTRACTS.find(
    ({ name }) => name === "research_module",
  )!;
  server.registerCanonicalPrompt(
    prompt.name,
    { argsSchema: iaPromptArgumentsSchema(prompt) },
    () => ({ messages: [] }),
  );
  const client = await connect(server);
  try {
    const started = await createInventionService().start({
      workspace,
      name: "Scope",
      goal: "Verify scoped discovery",
    });
    expect(started.ok).toBe(true);
    const paths = await client.listResourceTemplates();
    expect(paths.resourceTemplates).toHaveLength(7);
    expect((await client.listResources()).resources).toEqual([]);
    const evidence = createEvidence(
      undefined,
      { id: "fixture", name: "Fixture", version: null },
      {
        operation: "check_build_task",
        parameters: {},
        result: { count: 3 },
        confidence: "observed",
      },
    );
    const bundle = join(workspace, "evidence.json");
    await writeFile(
      bundle,
      serializeEvidenceBundle(createImmutableEvidenceBundle([evidence])),
    );
    const attach = bundleOperations.find(
      ({ name }) => name === "attach_project_evidence",
    )!;
    await attach.run(
      { workspace, bundle, reference: "REA fixture" },
      new AbortController().signal,
    );
    const encoded = encodeURIComponent(workspace);
    const evidenceUri = `ia://evidence/${evidence.evidence_id}?workspace=${encoded}&revision=1`;
    const read = (await client.readResource({ uri: evidenceUri })).contents[0];
    expect(read && "text" in read && JSON.parse(read.text)).toMatchObject({
      revision: 1,
      value: {
        evidence: {
          evidence_id: evidence.evidence_id,
          normalized_result: { count: 3 },
        },
      },
    });
    await expect(
      client.readResource({
        uri: evidenceUri.replace(
          encoded,
          encodeURIComponent(unexpectedWorkspace),
        ),
      }),
    ).rejects.toThrow();
    const uri = `ia://node/1?workspace=${encoded}&revision=1`;
    expect((await client.readResource({ uri })).contents).toMatchObject([
      { uri, mimeType: "application/json" },
    ]);
    await expect(
      client.readResource({ uri: uri.replace("revision=1", "revision=2") }),
    ).rejects.toThrow(/revision/);
    await expect(client.readResource({ uri: "ia://node/1" })).rejects.toThrow();
    const args = {
      ref: { type: "ref/prompt" as const, name: prompt.name },
      argument: { name: "node_id", value: "" },
    };
    expect((await client.complete(args)).completion.values).toEqual([]);
    expect(
      (
        await client.complete({
          ...args,
          context: { arguments: { workspace: unexpectedWorkspace } },
        })
      ).completion.values,
    ).toEqual([]);
    expect(
      (
        await client.complete({
          ...args,
          context: { arguments: { workspace } },
        })
      ).completion.values,
    ).toEqual(["1"]);
    expect(
      (
        await client.complete({
          ...args,
          argument: { name: "evidence_id", value: "ev_" },
          context: { arguments: { workspace } },
        })
      ).completion.values,
    ).toEqual([evidence.evidence_id]);
  } finally {
    await client.close();
    await server.close();
    await rm(workspace, { recursive: true, force: true });
    await rm(unexpectedWorkspace, { recursive: true, force: true });
  }
});
