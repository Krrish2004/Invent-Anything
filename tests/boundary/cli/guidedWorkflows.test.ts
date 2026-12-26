import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import {
  connectLocalToolsMcp,
  localToolsMcpEnvironment,
} from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const WORKFLOW_IDS = [
  "invent_anything",
  "design_architecture",
  "research_module",
  "acquire_reference",
  "create_toolset",
  "build_and_integrate",
  "adopt_and_extend",
  "resume_invention",
  "verify_delivery",
] as const;

const entrypoint = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
const execute = promisify(execFile);

const cli = (workspace: string, args: readonly string[] = []) =>
  execute(
    process.execPath,
    [entrypoint, "guided-workflows", ...args, "--json"],
    {
      cwd: workspace,
      env: localToolsMcpEnvironment({
        IA_TOOL_HOME: join(workspace, "registry"),
      }),
      timeout: 10_000,
    },
  );

const renderFlags = (workflowId: string, json: string) => [
  "--action",
  "render",
  "--workflow-id",
  workflowId,
  "--arguments-json",
  json,
];

it("lists every native IA prompt through the guided workflows tool and CLI", async () => {
  const workspace = await createTestTempDirectory("ia-guided-list-");
  const { client, call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const [{ prompts }, tool, run] = await Promise.all([
    client.listPrompts(),
    call("guided_workflows", { action: "list" }),
    cli(workspace),
  ]);

  expect(prompts.map(({ name }) => name).sort()).toEqual(
    [...WORKFLOW_IDS].sort(),
  );
  const workflows = prompts.map((prompt) => {
    const args = prompt.arguments ?? [];
    expect(
      new Set(args.filter(({ required }) => required).map(({ name }) => name)),
    ).toEqual(
      new Set(
        prompt.name === "invent_anything"
          ? ["name", "workspace"]
          : ["workspace"],
      ),
    );
    return {
      workflow_id: prompt.name,
      description: prompt.description,
      arguments: args.map((arg) => ({
        name: arg.name,
        description: arg.description,
        required: arg.required === true,
      })),
    };
  });
  const result = { action: "list", workflows };
  expect(tool.isError, JSON.stringify(tool.content)).not.toBe(true);
  expect(tool.structuredContent).toEqual(result);
  expect(JSON.parse(run.stdout)).toEqual(result);
  expect(await readdir(workspace)).toEqual([]);
});

it("renders every workflow identically to the matching native MCP prompt", async () => {
  const workspace = await createTestTempDirectory("ia-guided-render-");
  const { client, call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const { tools } = await client.listTools();
  const toolNames = new Set(tools.map(({ name }) => name));

  for (const id of WORKFLOW_IDS) {
    const context: Record<string, string> = { workspace };
    if (id === "invent_anything") {
      context.name = 'Engine "Δ"';
      context.source_reference = "Requirements §§ 3–4";
    }
    const [native, tool, run] = await Promise.all([
      client.getPrompt({ name: id, arguments: context }),
      call("guided_workflows", {
        action: "render",
        workflow_id: id,
        arguments: context,
      }),
      cli(workspace, renderFlags(id, JSON.stringify(context))),
    ]);
    expect(native.messages, id).toHaveLength(1);
    const content = native.messages[0]?.content;
    if (content?.type !== "text") throw new Error(`Expected text for ${id}`);
    const prompt = content.text;
    expect(prompt, id).toContain(JSON.stringify(workspace));
    if (id === "invent_anything") {
      expect(prompt).toContain("start_invention");
      expect(prompt).toContain(JSON.stringify(context.name));
      expect(prompt).toContain(JSON.stringify(context.source_reference));
    }
    const toolRefs = [...prompt.matchAll(/^  Tools: (.+)$/gmu)].flatMap(
      ([, list]) => list!.replaceAll("`", "").split(", "),
    );
    expect(toolRefs.length, id).toBeGreaterThan(0);
    for (const name of toolRefs) expect(toolNames, id).toContain(name);

    const result = {
      action: "render",
      workflow_id: id,
      rendered_prompt: prompt,
    };
    expect(tool.isError, JSON.stringify(tool.content)).not.toBe(true);
    expect(tool.structuredContent, id).toEqual(result);
    expect(JSON.parse(run.stdout), id).toEqual(result);
  }
  expect(await readdir(workspace)).toEqual([]);
});

it("rejects invalid workflow selection and arguments without writing files", async () => {
  const workspace = await createTestTempDirectory("ia-guided-invalid-");
  const { client, call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const cases = [
    { id: "not_a_workflow", args: { workspace } },
    { id: "verify_delivery", args: {} },
    { id: "invent_anything", args: { workspace } },
    { id: "verify_delivery", args: { workspace: "  " } },
    { id: "verify_delivery", args: { workspace: "relative" } },
    { id: "verify_delivery", args: { workspace, unexpected: "value" } },
    { id: "verify_delivery", args: { workspace: 42 } },
  ];
  for (const { id, args } of cases) {
    const result = await call("guided_workflows", {
      action: "render",
      workflow_id: id,
      arguments: args,
    });
    expect(result.isError, JSON.stringify({ id, args })).toBe(true);
  }
  await expect(
    client.getPrompt({ name: "verify_delivery", arguments: {} }),
  ).rejects.toThrow();
  await expect(
    client.getPrompt({
      name: "verify_delivery",
      arguments: { workspace, unknown: "value" },
    }),
  ).rejects.toThrow();

  for (const flags of [
    renderFlags("not_a_workflow", JSON.stringify({ workspace })),
    renderFlags("verify_delivery", '{"workspace":42}'),
    renderFlags("verify_delivery", "{"),
    renderFlags("invent_anything", JSON.stringify({ workspace })),
  ]) {
    await expect(cli(workspace, flags)).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('"code":"invalid_request"'),
    });
  }
  expect(await readdir(workspace)).toEqual([]);
});
