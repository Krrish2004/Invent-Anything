import { expect, vi } from "vitest";
import {
  mcpTest as it,
  type TestMcp,
} from "../../tests/support/mcp/mcpFixture.js";
import { parseMcpToolError } from "../../tests/fixtures/mcpToolError.js";
import { InventionService } from "../application/invention/InventionService.js";
import type { InventionLedger } from "../domain/invention/inventionLedger.js";
import { inventionResultSchema } from "../domain/invention/inventionResults.js";
import { ok } from "../domain/result.js";
import { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { registerInventionTools } from "./registerInventionTools.js";
import { ToolResultDelivery } from "./ToolResultDelivery.js";

const WORKSPACE = "/work/space";
const TOOL_NAMES = [
  "start_invention",
  "propose_invention_tree",
  "record_invention_knowledge",
  "decide_invention_node",
  "submit_invention_build",
  "inspect_invention",
  "gather_invention_knowledge",
  "claim_invention_node",
  "publish_invention_to_catalog",
  "search_invention_catalog",
  "extend_invention_tree",
  "reverify_invention",
  "survey_invention_tests",
  "verify_invention",
  "adopt_invention",
  "configure_invention",
  "tidy_invention_tree",
  "dispatch_invention",
  "plan_invention",
  "harden_invention",
  "repair_invention",
];

const fixture = async (mcp: TestMcp) => {
  const ledgers = new Map<string, InventionLedger>();
  const store = {
    read: async (workspace: string) => ok(ledgers.get(workspace) ?? null),
    write: async (workspace: string, ledger: InventionLedger) => {
      ledgers.set(workspace, ledger);
      return ok(null);
    },
  };
  const probe = { measure: vi.fn(), runTest: vi.fn() };
  const server = new EvidenceMcpServer(
    { name: "invention-fixture", version: "1" },
    { capabilities: { tools: { listChanged: true } } },
    undefined,
    new ToolResultDelivery(1024 * 1024),
    undefined,
    "full",
    undefined,
    undefined,
  );
  registerInventionTools(server, new InventionService(store, probe));
  return mcp.connect(server, { name: "invention-client", version: "1" });
};

const start = (client: Awaited<ReturnType<typeof fixture>>) =>
  client.callTool({
    name: "start_invention",
    arguments: { workspace: WORKSPACE, name: "Widget", goal: "Make widgets" },
  });

it("lists the registered invention tools", async ({ mcp }) => {
  const client = await fixture(mcp);
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name).toSorted()).toEqual(
    [...TOOL_NAMES].toSorted(),
  );
});

it("routes hardening to the service through its builder prerequisite", async ({
  mcp,
}) => {
  const client = await fixture(mcp);
  const started = await start(client);
  expect(started.isError).not.toBe(true);
  const result = await client.callTool({
    name: "harden_invention",
    arguments: { workspace: WORKSPACE },
  });
  expect(parseMcpToolError(result).error.message).toContain(
    "Declare builder in .ia/config.json",
  );
});

it("starts then inspects an invention with schema-valid structured content", async ({
  mcp,
}) => {
  const client = await fixture(mcp);
  const started = await start(client);
  expect(started.isError).not.toBe(true);
  expect(() =>
    inventionResultSchema.parse(started.structuredContent),
  ).not.toThrow();
  const inspected = await client.callTool({
    name: "inspect_invention",
    arguments: { workspace: WORKSPACE, view: "tree" },
  });
  expect(inspected.isError).not.toBe(true);
  expect(() =>
    inventionResultSchema.parse(inspected.structuredContent),
  ).not.toThrow();
});

it("reports a rule violation with its message and rule as data (R10)", async ({
  mcp,
}) => {
  const client = await fixture(mcp);
  await start(client);
  const refused = await client.callTool({
    name: "decide_invention_node",
    arguments: {
      workspace: WORKSPACE,
      node_id: "1",
      decision: {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: 5,
        depends_on: [],
      },
    },
  });
  const { error } = parseMcpToolError(refused);
  expect(error.message).toContain("has no recorded knowledge");
  expect(error.details?.issues).toEqual([
    expect.objectContaining({
      observed: { rule: "knowledge_required", node_id: "1" },
    }),
  ]);
});

it("refuses invalid input as an error result", async ({ mcp }) => {
  const client = await fixture(mcp);
  const result = await client.callTool({
    name: "start_invention",
    arguments: { workspace: "relative", name: "", goal: "" },
  });
  expect(result.isError).toBe(true);
});
