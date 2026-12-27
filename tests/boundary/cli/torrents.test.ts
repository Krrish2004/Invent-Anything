import { execFile } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "vitest";

import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const entrypoint = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
const execute = promisify(execFile);

const cli = (toolHome: string, args: readonly string[]) =>
  execute(process.execPath, [entrypoint, ...args, "--json"], {
    env: {
      PATH: process.env.PATH,
      IA_LOG_LEVEL: "silent",
      IA_TOOL_HOME: toolHome,
    },
    timeout: 10_000,
  });

it("previews torrent download from a CLI JSON file without changing the workspace", async () => {
  const workspace = await createTestTempDirectory("ia-torrent-preview-");
  const file = join(workspace, "request with spaces.json");
  const identifier = "ia-torrent-preview-fixture";
  const input = JSON.stringify({ identifier, workspace });
  await writeFile(file, input);
  const run = await cli(join(workspace, "registry"), [
    "torrent-download",
    file,
  ]);
  expect(JSON.parse(run.stdout)).toMatchObject({
    preview: true,
    identifier,
    workspace,
  });
  expect(await readdir(workspace)).toEqual(["request with spaces.json"]);
  expect(await readFile(file, "utf8")).toBe(input);
});

it.each([
  ["torrent-find", { query: 42 }],
  [
    "torrent-download",
    { identifier: "ia-torrent-preview-fixture", workspace: "relative" },
  ],
] as const)("rejects invalid CLI input for %s", async (command, input) => {
  const toolHome = await createTestTempDirectory("ia-torrent-cli-");
  await expect(
    cli(toolHome, [command, JSON.stringify(input)]),
  ).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining('"code":"invalid_request"'),
  });
});

it("rejects invalid MCP requests and previews a valid download without writes", async () => {
  const workspace = await createTestTempDirectory("ia-torrent-mcp-");
  const { call } = await connectLocalToolsMcp({
    IA_TOOL_HOME: join(workspace, "registry"),
  });
  const identifier = "ia-torrent-preview-fixture";
  expect((await call("torrent_find", { query: 42 })).isError).toBe(true);
  expect(
    (await call("torrent_download", { identifier, workspace: "relative" }))
      .isError,
  ).toBe(true);
  const result = await call("torrent_download", { identifier, workspace });
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({
    preview: true,
    identifier,
    workspace,
  });
  expect(await readdir(workspace)).toEqual([]);
});

it("includes both torrent tools in the strict doctor inventory", async () => {
  const toolHome = await createTestTempDirectory("ia-torrent-doctor-");
  const result = await cli(toolHome, ["mcp", "doctor"]);
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: true,
    tools: { observed: 47, expected: 47, ok: true },
    prompts: { observed: 9, expected: 9, ok: true },
  });
});
