import { join } from "node:path";
import { mkdir, writeFile, readFile, symlink, unlink } from "node:fs/promises";
import { expect, it } from "vitest";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

it("orders missing tools before implementation, rejects cycles and resumes child architectures", async () => {
  const workspace = await createTestTempDirectory("ia-tool-project-");
  const { call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const sources = [
    { basis: "observed", reference: "Example specification, section 2" },
  ];
  const setup = async (name: string, args: Record<string, unknown>) => {
    const result = await call(name, { workspace, ...args });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  };
  await setup("start_invention", {
    architecture_first: true,
    name: "Report",
    goal: "Present the existing data",
  });
  const core = {
    id: "parse",
    description: "Read the record stream",
    reference: "Reference parser",
  };
  const view = {
    id: "display",
    description: "Emit summary",
    reference: "Report view",
    depends_on: ["parse"],
  };
  const plan = { workspace, tools: [view, core] };
  const create = { action: "create", apply: true, plan };
  expect((await call("tool_creator", create)).isError).toBe(true);
  await setup("record_invention_knowledge", {
    node_id: "1",
    what_it_is: "Dataset",
    what_it_does: "Provides input",
    sources,
  });
  await setup("decide_invention_node", {
    node_id: "1",
    decision: { kind: "atomic_fact", statement: "Dataset exists", sources },
  });
  const cyclic = await call("tool_creator", {
    ...create,
    plan: { workspace, tools: [view, { ...core, depends_on: ["display"] }] },
  });
  expect(cyclic.isError).toBe(true);
  expect(JSON.stringify(cyclic.content)).toContain("cycle");
  const preview = await call("tool_creator", { action: "plan", plan });
  expect(preview.structuredContent).toMatchObject({
    applied: false,
    projects: [{ id: "parse", language: "rust" }, { id: "display" }],
  });
  const manifest = join(workspace, ".ia", "toolset.json");
  await expect(readFile(manifest)).rejects.toMatchObject({ code: "ENOENT" });
  if (process.platform !== "win32") {
    const redirected = await createTestTempDirectory("ia-redirect-");
    const link = join(workspace, ".ia", "tools");
    await symlink(redirected, link);
    expect((await call("tool_creator", create)).isError).toBe(true);
    await expect(readFile(manifest)).rejects.toMatchObject({ code: "ENOENT" });
    await unlink(link);
  }
  const first = await call("tool_creator", create);
  expect(first.isError, JSON.stringify(first.content)).not.toBe(true);
  expect((await call("tool_creator", create)).structuredContent).toEqual(
    first.structuredContent,
  );
  const child = join(workspace, ".ia", "tools", "display");
  expect(
    JSON.parse(await readFile(join(child, ".ia", "invention.json"), "utf8")),
  ).toMatchObject({ architecture_first: true, name: "display" });
  expect(JSON.parse(await readFile(manifest, "utf8"))).toEqual({
    required: ["display", "parse"],
  });
  expect(
    (await call("tool_creator", { action: "run", id: "parse", input: "" }))
      .isError,
  ).toBe(true);
});

it("keeps built-in tools usable when an installed record cannot be read", async () => {
  const root = await createTestTempDirectory("ia-broken-tool-");
  const directory = join(root, "tool-broken", "installed");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "record.json"), "{");
  const { client, call } = await connectLocalToolsMcp({ IA_TOOL_HOME: root });
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  expect(names).toContain("start_invention");
  expect(names).not.toContain("ia_broken");
  expect(
    (await call("tool_creator", { action: "list" })).structuredContent,
  ).toMatchObject({
    tools: [],
    problems: [expect.stringContaining("ia_broken")],
  });
});
