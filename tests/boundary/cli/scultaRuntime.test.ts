import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const launcher = resolve("scripts/ia.mjs");
const code = "base = box(2,3,4)";

it("runs the pinned Sculta engine without a system executable", async () => {
  const cwd = await createTestTempDirectory("ia-sculta-");
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [launcher, "sculta", ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
      input: code,
      timeout: 10000,
    });
  const result = run("eval", "--json", "-");
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: true,
    parts: { base: { volume: 24, watertight: true } },
  });
  expect(run("eval", "--invalid-flag").status).toBe(2);
});

it("starts Sculta MCP over stdio with a caller-selected workspace", async () => {
  const cwd = await createTestTempDirectory("ia-sculta-");
  const client = new Client({ name: "sculta-test", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [launcher, "sculta", "mcp", "--root", cwd],
        cwd,
        env: { PATH: "" },
      }),
    );
    const response = await client.callTool({
      name: "eval",
      arguments: { code },
    });
    expect(response.isError).not.toBe(true);
    expect(JSON.stringify(response.content)).toContain("base");
  } finally {
    await client.close();
  }
});
