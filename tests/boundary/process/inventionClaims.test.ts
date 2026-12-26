import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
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
const knowledge = (workspace: string, node_id: string) => ({
  workspace,
  node_id,
  what_it_is: `subject of ${node_id}`,
  what_it_does: "works",
  sources: [{ basis: "observed", reference: "test" }],
});
const buildable = (workspace: string, node_id: string, file: string) => ({
  workspace,
  node_id,
  decision: {
    kind: "buildable",
    interface: "export const value: number",
    approach: "a constant",
    test_plan: "the constant is read",
    estimated_loc: 2,
    depends_on: [],
    files: [file],
  },
});

const readyWorkspace = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-claims-");
  await cli("start-invention", { workspace, name: "Engine", goal: "go" });
  await cli("record-invention-knowledge", knowledge(workspace, "1"));
  await cli("decide-invention-node", {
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
  for (const [id, file] of [
    ["1.1", "left.mjs"],
    ["1.2", "right.mjs"],
  ] as const) {
    await cli("record-invention-knowledge", knowledge(workspace, id));
    await cli("decide-invention-node", buildable(workspace, id, file));
  }
  return workspace;
};

it("hands two simultaneous claimers different nodes and refuses a build from the wrong agent", async () => {
  const workspace = await readyWorkspace();
  const results = await Promise.all(
    ["alpha", "beta"].map((agent) =>
      run("claim-invention-node", { workspace, agent }),
    ),
  );
  for (const { exitCode, stdout } of results) expect(exitCode, stdout).toBe(0);
  const claimed = results.map(
    ({ stdout }) => (JSON.parse(stdout) as Json).claim.node_id as string,
  );
  expect(new Set(claimed).size).toBe(2);
  expect([...claimed].sort()).toEqual(["1.1", "1.2"]);

  const stored = JSON.parse(
    await readFile(join(workspace, ".ia/claims.json"), "utf8"),
  ) as Json;
  const claims = (Array.isArray(stored) ? stored : stored.claims) as Json[];
  expect(
    claims.map((entry) => `${entry.agent}:${entry.node_id}`).sort(),
  ).toEqual([`alpha:${claimed[0]}`, `beta:${claimed[1]}`].sort());

  await writeFile(join(workspace, "left.mjs"), "export const value = 1;\n");
  await writeFile(join(workspace, "right.mjs"), "export const value = 2;\n");
  const file = claimed[0] === "1.1" ? "left.mjs" : "right.mjs";
  const { exitCode, stdout } = await run("submit-invention-build", {
    workspace,
    node_id: claimed[0],
    agent: "beta",
    files: [file],
    test_files: [],
    test_command: ["true"],
  });
  expect(exitCode).not.toBe(0);
  const refusal = JSON.parse(stdout) as Json;
  expect(refusal.details.issues[0].observed.rule).toBe("claimed_elsewhere");
}, 120_000);
