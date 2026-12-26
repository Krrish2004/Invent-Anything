import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect } from "vitest";

import { createTestTempDirectory } from "./temporaryDirectory.js";

const entrypoint = fileURLToPath(
  new URL("../../scripts/ia.mjs", import.meta.url),
);

export type Json = Record<string, any>;

/** Run one `rea` command through the built CLI with a JSON request; the exit code and parsed stdout. */
export const run = (
  command: string,
  request: object,
  env: Record<string, string> = {},
) => runArgs([command, JSON.stringify(request)], env);

/** Run a command that must exit 0. */
export const cli = async (
  command: string,
  request: object,
  env: Record<string, string> = {},
): Promise<Json> => {
  const { exitCode, json } = await run(command, request, env);
  expect(exitCode, JSON.stringify(json)).toBe(0);
  return json;
};

/** Write a file in the workspace, creating its folders. */
export const put = async (workspace: string, path: string, text: string) => {
  await mkdir(dirname(join(workspace, path)), { recursive: true });
  await writeFile(join(workspace, path), text);
};

export const sources = [{ basis: "observed", reference: "v18 test" }];

/** Record knowledge on a node through the CLI. */
export const know = (workspace: string, node_id: string) =>
  cli("record-invention-knowledge", {
    workspace,
    node_id,
    what_it_is: `subject of ${node_id}`,
    what_it_does: "works",
    sources,
  });

/** Decide a node through the CLI; the call must succeed. */
export const decide = (workspace: string, node_id: string, decision: object) =>
  cli("decide-invention-node", { workspace, node_id, decision });

/** A buildable decision planning the given files. */
export const buildable = (
  files: string[],
  extra: Record<string, unknown> = {},
) => ({
  kind: "buildable",
  interface: "export name",
  approach: "write a constant",
  test_plan: "node:test beside the file",
  estimated_loc: 5,
  depends_on: [],
  files,
  ...extra,
});

/** Start an invention in a fresh workspace configured with `node --test` as its runner. */
export const startNode = async (prefix: string): Promise<string> => {
  const workspace = await createTestTempDirectory(prefix);
  await cli("start-invention", { workspace, name: "wc", goal: "count words" });
  await cli("configure-invention", {
    workspace,
    test_runner: { command: [process.execPath, "--test"] },
    apply: true,
  });
  return workspace;
};

/** Split the root into two leaves with knowledge recorded on all three nodes. */
export const splitRoot = async (
  workspace: string,
  extra: Record<string, unknown> = {},
) => {
  await know(workspace, "1");
  await decide(workspace, "1", {
    kind: "split",
    glue: "import both",
    children: [
      { title: "Alpha", goal: "the first part" },
      { title: "Beta", goal: "the second part" },
    ],
    ...extra,
  });
  await know(workspace, "1.1");
  await know(workspace, "1.2");
};

const passingTest = (stem: string) =>
  `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { inc, name } from "./${stem}.mjs";\ntest("name", () => assert.equal(name, "${stem}"));\ntest("inc", () => assert.equal(inc(1), 2));\n`;

/** Write `src/<stem>.mjs` and its passing test, and submit the build of `node_id`. */
export const buildLeaf = async (
  workspace: string,
  node_id: string,
  stem: string,
) => {
  await put(
    workspace,
    `src/${stem}.mjs`,
    `export const name = "${stem}";\nexport const inc = (n) => n + 1;\n`,
  );
  await put(workspace, `src/${stem}.test.mjs`, passingTest(stem));
  return cli("submit-invention-build", {
    workspace,
    node_id,
    files: [`src/${stem}.mjs`],
    test_files: [`src/${stem}.test.mjs`],
    test_command: [process.execPath, "--test", `src/${stem}.test.mjs`],
  });
};

/** Run `rea <args...>` through the built CLI; the exit code and parsed stdout. */
export const runArgs = (
  args: string[],
  env: Record<string, string> = {},
): Promise<{ exitCode: number; json: Json }> =>
  new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [entrypoint, ...args, "--json"],
      {
        env: { PATH: process.env.PATH, REA_LOG_LEVEL: "silent", ...env },
        timeout: 280_000,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error !== null && typeof error.code !== "number")
          return reject(error);
        resolve({
          exitCode: typeof error?.code === "number" ? error.code : 0,
          json: JSON.parse(stdout) as Json,
        });
      },
    );
  });
