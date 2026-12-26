import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const entrypoint = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
type Json = Record<string, any>;
const run = (command: string, request: object) =>
  new Promise<{ exitCode: number; stdout: string }>((resolve, reject) => {
    execFile(
      process.execPath,
      [entrypoint, command, JSON.stringify(request), "--json"],
      {
        env: { PATH: process.env.PATH, REA_LOG_LEVEL: "silent" },
        timeout: 60_000,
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
const cli = async (command: string, request: object): Promise<Json> => {
  const { exitCode, stdout } = await run(command, request);
  expect(exitCode, stdout).toBe(0);
  return JSON.parse(stdout) as Json;
};
const knowledge = (workspace: string, node_id: string, more: object = {}) => ({
  workspace,
  node_id,
  what_it_is: `subject of ${node_id}`,
  what_it_does: "works",
  sources: [{ basis: "observed", reference: "test" }],
  ...more,
});
const ledgerPath = (workspace: string) => join(workspace, ".ia/invention.json");
const readLedger = async (workspace: string): Promise<Json> =>
  JSON.parse(await readFile(ledgerPath(workspace), "utf8")) as Json;

const splitWorkspace = async (): Promise<{
  workspace: string;
  revision: number;
}> => {
  const workspace = await createTestTempDirectory("rea-invention-lock-");
  await cli("start-invention", { workspace, name: "Engine", goal: "go" });
  await cli("record-invention-knowledge", knowledge(workspace, "1"));
  const split = await cli("decide-invention-node", {
    workspace,
    node_id: "1",
    decision: {
      kind: "split",
      glue: "joined",
      children: [
        { title: "left", goal: "left half" },
        { title: "right", goal: "right half" },
      ],
    },
  });
  expect(split.revision).toBeGreaterThan(1);
  return { workspace, revision: (await readLedger(workspace)).revision };
};

it("commits two concurrent CLI processes without a lost update", async () => {
  const { workspace, revision } = await splitWorkspace();
  const results = await Promise.all(
    ["1.1", "1.2"].map((node) =>
      run("record-invention-knowledge", knowledge(workspace, node)),
    ),
  );
  for (const { exitCode, stdout } of results) expect(exitCode, stdout).toBe(0);
  const ledger = await readLedger(workspace);
  expect(ledger.revision).toBe(revision + 2);
  expect(ledger.nodes["1.1"].knowledge).toMatchObject({
    what_it_is: "subject of 1.1",
  });
  expect(ledger.nodes["1.2"].knowledge).toMatchObject({
    what_it_is: "subject of 1.2",
  });
  await expect(access(join(workspace, ".ia/lock"))).rejects.toMatchObject({
    code: "ENOENT",
  });
}, 90_000);

it("refuses a stale expected_revision with the stale_revision rule", async () => {
  const { workspace, revision } = await splitWorkspace();
  await cli("record-invention-knowledge", knowledge(workspace, "1.1"));
  const { exitCode, stdout } = await run(
    "record-invention-knowledge",
    knowledge(workspace, "1.2", { expected_revision: revision }),
  );
  expect(exitCode).not.toBe(0);
  const refusal = JSON.parse(stdout) as Json;
  expect(refusal.details.issues).toEqual([
    expect.objectContaining({
      observed: expect.objectContaining({ rule: "stale_revision" }),
    }),
  ]);
  const ledger = await readLedger(workspace);
  expect(ledger.revision).toBe(revision + 1);
  expect(ledger.nodes["1.2"].knowledge).toBeNull();
}, 90_000);
