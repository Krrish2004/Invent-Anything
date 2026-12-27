import { execFile } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { it, expect } from "vitest";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const exec = promisify(execFile);
const launcher = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
const isolated = async () => {
  const home = await createTestTempDirectory("ia-host-");
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    USERPROFILE: home,
    IA_CONFIG_HOME: join(home, "conf"),
    XDG_CACHE_HOME: join(home, "cache"),
    IA_TOOL_HOME: join(home, "tools"),
  };
  const cli = (...args: string[]) =>
    exec(process.execPath, [launcher, ...args], {
      env,
      cwd: home,
      timeout: 20000,
    });
  return { cli, home, env };
};
it("supports stable bounded guidance across installed CLI and MCP", async () => {
  const { cli, env } = await isolated();
  const { client, call } = await connectLocalToolsMcp(env);
  expect(client.getInstructions()).toContain("return to the parent");
  const page = JSON.parse(
    (await cli("guidance", "--query", "architecture", "--limit", "1", "--json"))
      .stdout,
  );
  expect(page.sections).toHaveLength(1);
  const first = page.sections[0];
  expect(
    (await call("search_guidance", { query: "architecture", limit: 1 }))
      .structuredContent,
  ).toEqual(page);
  const next = await call("search_guidance", {
    query: "architecture",
    limit: 1,
    cursor: page.next_cursor,
  });
  expect(
    (next.structuredContent as Record<string, unknown>).sections,
  ).not.toEqual(page.sections);
  expect(
    (await call("search_guidance", { query: "test", cursor: page.next_cursor }))
      .isError,
  ).toBe(true);
  const section = await call("read_guidance_section", {
    locator: first.locator,
    limit: 1,
  });
  expect((section.structuredContent as Record<string, unknown>).text).toContain(
    first.title,
  );
  expect(
    (await call("read_guidance_section", { locator: "../../package.json" }))
      .isError,
  ).toBe(true);
  const names = (await client.listTools()).tools;
  for (const t of names) expect(t.outputSchema, t.name).toBeDefined();
});
it("previews settings offline, applies explicitly, respects overrides and backs up", async () => {
  const { home, cli, env } = await isolated();
  const key = "IA_MCP_INPUT_SCHEMA_PROFILE";
  const preview = JSON.parse(
    (await cli("config", "--set", key + "=full", "--json")).stdout,
  );
  expect(preview.written).toBe(false);
  expect(await readdir(home)).toEqual([]);
  const change = JSON.parse(
    (await cli("config", "--set", key + "=full", "--apply", "--json")).stdout,
  );
  expect(change.written).toBe(true);
  const { call } = await connectLocalToolsMcp({ ...env, [key]: "compact" });
  const inspection = await call("inspect_engineering_settings", { key });
  expect(
    (inspection.structuredContent as Record<string, unknown>).settings,
  ).toEqual([
    expect.objectContaining({
      effective: "compact",
      stored: "full",
      origin: "environment",
    }),
  ]);
  expect(
    (
      await call("update_engineering_settings", {
        set: { IA_MCP_TOOL_FAMILIES: "bad" },
        apply: true,
      })
    ).isError,
  ).toBe(true);
  const updated = await call("update_engineering_settings", {
    unset: [key],
    apply: true,
  });
  expect(
    JSON.parse(
      await readFile(
        String((updated.structuredContent as Record<string, unknown>).backup),
        "utf8",
      ),
    ),
  ).toEqual({ [key]: "full" });
  expect(JSON.parse(await readFile(change.path, "utf8"))).toEqual({});
  const profile = "IA_MCP_TOOL_CATALOG_PROFILE";
  await call("update_engineering_settings", {
    set: { [profile]: "hot-cold" },
    apply: true,
  });
  const pending = await call("inspect_engineering_settings", { key: profile });
  expect(pending.structuredContent).toMatchObject({
    settings: [
      {
        effective: "full",
        origin: "default",
        next_start: "hot-cold",
        next_origin: "user",
        restart_required: true,
      },
    ],
  });
  const active = JSON.parse(
    (await cli("config", "--get", profile, "--json")).stdout,
  );
  expect(active.settings[0]).toMatchObject({
    effective: "hot-cold",
    origin: "user",
    restart_required: false,
  });
  await writeFile(change.path, "malformed");
  await expect(cli("config", "--json")).rejects.toMatchObject({ code: 1 });
  await cli("--help");
  await expect(cli("doctor", "--json")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining('"healthy":false'),
  });
  await cli("config", "--recover", "--json");
  expect(await readFile(change.path, "utf8")).toBe("malformed");
  const recovery = JSON.parse(
    (await cli("config", "--recover", "--apply", "--json")).stdout,
  );
  expect(await readFile(recovery.backup, "utf8")).toBe("malformed");
  await cli("config", "--json");
});
it("retains an unfiltered JSON result only on request and pages it without splitting UTF-8", async () => {
  const { cli, home } = await isolated();
  const flags = [
    "guided-workflows",
    "--action",
    "render",
    "--workflow-id",
    "invent_anything",
    "--arguments-json",
    JSON.stringify({ workspace: home, name: "Δ 🐾 東京" }),
    "--json",
  ];
  const normal = await cli(...flags, "--no-retain");
  expect(await readdir(home)).toEqual([]);
  const saved = await cli(
    ...flags,
    "--retain",
    "--filter-output",
    "workflow_id",
  );
  const { id, bytes } = JSON.parse(saved.stderr).retained_result;
  expect(saved.stdout).not.toContain("東京");
  const original = await readFile(
    join(home, "cache", "ia", "results", id + ".json"),
    "utf8",
  );
  expect(JSON.parse(original)).toEqual(JSON.parse(normal.stdout));
  expect(Buffer.byteLength(original)).toBe(bytes);
  const split =
    Buffer.byteLength(original.slice(0, original.indexOf("🐾"))) + 1;
  const first = JSON.parse(
    (await cli("retained-result", id, "--limit", String(split), "--json"))
      .stdout,
  );
  const second = JSON.parse(
    (
      await cli(
        "retained-result",
        id,
        "--offset",
        String(first.next_offset),
        "--json",
      )
    ).stdout,
  );
  expect(first.text + second.text).toEqual(original);
  await cli("retained-result", id, "--remove", "--json");
  await expect(cli("retained-result", id, "--json")).rejects.toMatchObject({
    code: 1,
  });
});
it.each(["csv", "tsv"])(
  "renders IA metadata and selected %s columns",
  async (format) => {
    const { cli } = await isolated();
    const { stdout } = await cli(
      "guided-workflows",
      "--filter-output",
      "workflows",
      "--columns",
      "workflow_id,description",
      "--format",
      format,
    );
    expect(stdout).toContain("# ia-delimited-v1 ");
    expect(stdout).toContain(
      "workflow_id" + (format === "csv" ? "," : "\t") + "description",
    );
    expect(stdout).toContain("invent_anything");
  },
);
