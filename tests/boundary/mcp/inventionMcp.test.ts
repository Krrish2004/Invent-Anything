import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const TOOLS = [
  "tool_creator",
  "torrent_find",
  "torrent_download",
  "claim_invention_node",
  "decide_invention_node",
  "gather_invention_knowledge",
  "inspect_invention",
  "propose_invention_tree",
  "publish_invention_to_catalog",
  "record_invention_knowledge",
  "search_invention_catalog",
  "start_invention",
  "submit_invention_build",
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
].sort();
const sources = [{ basis: "observed", reference: "mcp test" }];

it("serves only IA tools and a guided workflow on one connection", async () => {
  const { client } = await connectLocalToolsMcp();
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name).sort()).toEqual(TOOLS);
  const { prompts } = await client.listPrompts();
  expect(prompts.map(({ name }) => name)).toEqual(["invent_anything"]);
  const { messages } = await client.getPrompt({
    name: "invent_anything",
    arguments: { name: "Engine", workspace: "/work/engine" },
  });
  const content = messages[0]?.content;
  if (content?.type !== "text") throw new Error("Expected a workflow prompt");
  expect(content.text).toContain("start_invention");
  for (const line of content.text
    .split("\n")
    .filter((line) => line.startsWith("  Tools: "))) {
    for (const name of line.slice(9).replaceAll("`", "").split(", "))
      expect(TOOLS).toContain(name);
  }
});

it("honors full input and omitted output profiles without dropping tools", async () => {
  const { client } = await connectLocalToolsMcp({
    IA_MCP_INPUT_SCHEMA_PROFILE: "full",
    IA_MCP_OUTPUT_SCHEMA_PROFILE: "off",
  });
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name).sort()).toEqual(TOOLS);
  expect(tools.every((tool) => tool.outputSchema === undefined)).toBe(true);
});

it("delivers maintenance reports through the advertised schemas and forwards progress", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const { call } = await connectLocalToolsMcp();
  const started = await call("start_invention", {
    workspace,
    name: "Engine",
    goal: "Join two parts",
  });
  expect(started.isError).not.toBe(true);
  const preview = await call("repair_invention", { workspace });
  expect(preview.isError, JSON.stringify(preview.content)).not.toBe(true);
  expect(preview.structuredContent).toMatchObject({
    repair: { preview: [], nodes: [], skipped: [], stopped: "done" },
  });
  const config = await call("configure_invention", {
    workspace,
    apply: true,
    builder: { command: [process.execPath] },
  });
  expect(config.isError, JSON.stringify(config.content)).not.toBe(true);
  const messages: string[] = [];
  const hardened = await call(
    "harden_invention",
    { workspace, max_rounds: 1 },
    { onprogress: ({ message }) => messages.push(message ?? "") },
  );
  expect(hardened.isError, JSON.stringify(hardened.content)).not.toBe(true);
  expect(hardened.structuredContent).toMatchObject({
    harden: { rounds: [{ round: 1, surveyed: [] }], leaves: [] },
  });
  expect(messages).toContain("round");
});

it("drives a two-leaf invention to complete through the MCP server", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const { call } = await connectLocalToolsMcp();
  const step = async (name: string, input: Record<string, unknown>) => {
    const response = await call(name, { workspace, ...input });
    expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
    return response.structuredContent as Record<string, any>;
  };
  const know = (node_id: string) =>
    step("record_invention_knowledge", {
      node_id,
      what_it_is: "a part",
      what_it_does: "works",
      sources,
    });
  const started = await step("start_invention", {
    name: "Engine",
    goal: "join two parts",
  });
  expect(started.phase).toBe("decomposing");
  await know("1");
  await step("decide_invention_node", {
    node_id: "1",
    decision: {
      kind: "split",
      glue: "import both",
      children: [
        { title: "Left", goal: "left part" },
        { title: "Right", goal: "right part" },
      ],
    },
  });
  for (const id of ["1.1", "1.2"]) {
    await know(id);
    await step("decide_invention_node", {
      node_id: id,
      decision: {
        kind: "buildable",
        interface: "default export",
        approach: "return a constant",
        test_plan: "import and check",
        estimated_loc: 3,
      },
    });
  }
  for (const [id, name] of [
    ["1.1", "left"],
    ["1.2", "right"],
  ] as const) {
    await writeFile(
      join(workspace, `${name}.mjs`),
      `export default "${name}";\n`,
    );
    await writeFile(
      join(workspace, `${name}.test.mjs`),
      `import v from "./${name}.mjs";\nif (v !== "${name}") process.exit(1);\n`,
    );
    const built = await step("submit_invention_build", {
      node_id: id,
      files: [`${name}.mjs`],
      test_files: [`${name}.test.mjs`],
      test_command: [process.execPath, `${name}.test.mjs`],
    });
    expect(built.build.passed).toBe(true);
  }
  await writeFile(
    join(workspace, "glue.test.mjs"),
    'import l from "./left.mjs";\nimport r from "./right.mjs";\nif (l + r !== "leftright") process.exit(1);\n',
  );
  const last = await step("submit_invention_build", {
    node_id: "1",
    files: [],
    test_files: ["glue.test.mjs"],
    test_command: [process.execPath, "glue.test.mjs"],
  });
  expect(last.phase).toBe("complete");
  const inspected = await step("inspect_invention", {
    view: "tree",
    verify_files: true,
  });
  expect(inspected.phase).toBe("complete");
  expect(inspected.rows).toHaveLength(3);
});

it("sends a progress notification for adopt_invention when a token is supplied", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await writeFile(join(workspace, "tiny.mjs"), "export default 1;\n");
  const { call } = await connectLocalToolsMcp();
  const messages: string[] = [];
  const response = await call(
    "adopt_invention",
    { workspace, files: ["tiny.mjs"], apply: true },
    { onprogress: (progress) => messages.push(progress.message ?? "") },
  );
  expect(response.isError, JSON.stringify(response.content)).not.toBe(true);
  expect(messages.length).toBeGreaterThan(0);
});
