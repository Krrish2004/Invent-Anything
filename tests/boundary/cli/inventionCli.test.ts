import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const entrypoint = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
const run = (arguments_: string[]) =>
  new Promise<{ exitCode: number; stdout: string }>((resolve, reject) => {
    execFile(
      process.execPath,
      [entrypoint, ...arguments_, "--json"],
      {
        env: { PATH: process.env.PATH, IA_LOG_LEVEL: "silent" },
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error !== null && typeof error.code !== "number")
          return reject(error);
        if (stderr !== "") return reject(new Error(stderr));
        resolve({
          exitCode: typeof error?.code === "number" ? error.code : 0,
          stdout,
        });
      },
    );
  });
type Json = Record<string, any>;
const cli = async (arguments_: string[]): Promise<Json> => {
  const { exitCode, stdout } = await run(arguments_);
  expect(exitCode, stdout).toBe(0);
  return JSON.parse(stdout) as Json;
};

it("starts and inspects an invention through the CLI", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const request = JSON.stringify({ workspace, name: "Engine", goal: "go" });
  const started = await cli(["start-invention", request]);
  expect(started).toMatchObject({ name: "Engine", phase: "decomposing" });
  const tree = await cli(["inspect-invention", workspace, "--view", "tree"]);
  expect(tree.rows).toEqual([expect.objectContaining({ node_id: "1" })]);
});

it("shares one ledger between the CLI and the MCP server", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const request = JSON.stringify({ workspace, name: "Shared", goal: "go" });
  const started = await cli(["start-invention", request]);
  const { call } = await connectLocalToolsMcp({
    REA_MCP_TOOL_FAMILIES: "invention",
  });
  const viaMcp = await call("inspect_invention", { workspace, view: "tree" });
  expect(viaMcp.isError).not.toBe(true);
  expect(viaMcp.structuredContent).toMatchObject({
    name: "Shared",
    revision: started.revision,
  });
  const known = await call("record_invention_knowledge", {
    workspace,
    node_id: "1",
    what_it_is: "a thing",
    what_it_does: "works",
    sources: [{ basis: "observed", reference: "test" }],
  });
  expect(known.isError).not.toBe(true);
  const after = await cli(["inspect-invention", workspace]);
  expect(after.revision).toBe((known.structuredContent as Json).revision);
  expect(after.revision).toBeGreaterThan(started.revision);
});

it("shows the same architecture and next step through CLI and MCP", async () => {
  const workspace = await createTestTempDirectory("ia-architecture-");
  const request = JSON.stringify({
    workspace,
    name: "Sensor Dashboard",
    goal: "Show current temperature",
    architecture_first: true,
  });
  const started = await cli(["start-invention", request]);
  const fromCli = await cli([
    "inspect-invention",
    workspace,
    "--view",
    "architecture",
  ]);
  const { call } = await connectLocalToolsMcp();
  const fromMcp = await call("inspect_invention", {
    workspace,
    view: "architecture",
  });
  expect(fromCli.revision).toBe(started.revision);
  expect(fromCli.architecture).toEqual({
    markdown: expect.stringContaining("Sensor Dashboard"),
    ready: false,
    next: {
      action: expect.any(String),
      node_id: "1",
      reason: expect.any(String),
    },
  });
  expect(fromMcp.isError).not.toBe(true);
  expect(fromMcp.structuredContent).toMatchObject({
    revision: fromCli.revision,
    architecture: fromCli.architecture,
  });
});
