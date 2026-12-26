import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "vitest";

import { AnalysisInputError } from "../../src/domain/analysisErrorCore.js";
import type { InventionResult } from "../../src/domain/invention/inventionResults.js";
import { createInventionService } from "../../src/composition/invention.js";
import { createTestTempDirectory } from "./temporaryDirectory.js";

export const service = createInventionService();
export const sources = [{ basis: "observed" as const, reference: "v3 test" }];

/** Unwrap an accepted invention result. */
export const must = (result: {
  ok: boolean;
  value?: InventionResult;
}): InventionResult => {
  expect(result.ok).toBe(true);
  return result.value!;
};

/** The refusal rule of a rejected invention call. */
export const ruleOf = (result: { ok: boolean; error?: unknown }): unknown => {
  expect(result.ok).toBe(false);
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  const issue = (result.error as AnalysisInputError).issues[0];
  return (issue?.observed as { rule?: string } | undefined)?.rule;
};

/** A buildable decision with optional planned files and size. */
export const leaf = (
  depends_on: string[],
  extra: { files?: string[]; estimated_loc?: number } = {},
) => ({
  kind: "buildable" as const,
  interface: "default export",
  approach: "return a constant",
  test_plan: "import and check",
  estimated_loc: extra.estimated_loc ?? 3,
  depends_on,
  ...(extra.files === undefined ? {} : { files: extra.files }),
});

export const know = async (workspace: string, node_id: string) =>
  must(
    await service.recordKnowledge({
      workspace,
      node_id,
      what_it_is: "a part",
      what_it_does: "works",
      sources,
    }),
  );

export const split = async (
  workspace: string,
  node_id: string,
  titles: [string, string],
) => {
  await know(workspace, node_id);
  must(
    await service.decide({
      workspace,
      node_id,
      decision: {
        kind: "split",
        glue: "import both",
        children: titles.map((title) => ({ title, goal: `${title} part` })),
      },
    }),
  );
};

/** Start an invention whose root is split in two; leaves have knowledge and decisions. */
export const twoLeaves = async (
  name: string,
  titles: [string, string],
  dependsOn: string[] = [],
  loc = 3,
): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-v3-");
  must(await service.start({ workspace, name, goal: "two parts" }));
  await split(workspace, "1", titles);
  await know(workspace, "1.1");
  await know(workspace, "1.2");
  must(
    await service.decide({
      workspace,
      node_id: "1.1",
      decision: leaf([], { estimated_loc: loc }),
    }),
  );
  must(
    await service.decide({
      workspace,
      node_id: "1.2",
      decision: leaf(dependsOn, { estimated_loc: loc }),
    }),
  );
  return workspace;
};

export const write = (workspace: string, name: string, text: string) =>
  writeFile(join(workspace, name), text);

export const build = (
  workspace: string,
  node_id: string,
  files: string[],
  script: string,
) => buildWith(workspace, node_id, { files, script });

export const buildWith = (
  workspace: string,
  node_id: string,
  options: { files: string[]; script: string } & Record<string, unknown>,
) => {
  const { script, ...rest } = options;
  return service.submitBuild({
    workspace,
    node_id,
    test_command: [process.execPath, script],
    ...rest,
  });
};

/** Node statuses by id from the tree view. */
export const statuses = async (
  workspace: string,
): Promise<Record<string, string>> => {
  const tree = must(await service.inspect({ workspace, view: "tree" }));
  return Object.fromEntries(
    (tree.rows ?? []).map((row) => [row.node_id, row.status]),
  );
};

export const aSource = "export function f(x) {\n  return x + 1;\n}\n";
export const bSource =
  'import { f } from "./a.mjs";\nexport default f(1) + 1;\n';

/** A two-leaf invention (a.mjs, then b.mjs importing it) built under a trivial passing test, with the root built when `complete`. */
export const builtPair = async (
  name: string,
  complete = true,
): Promise<string> => {
  const workspace = await twoLeaves(name, ["Alpha", "Beta"], ["1.1"]);
  await write(workspace, "a.mjs", aSource);
  await write(workspace, "b.mjs", bSource);
  await write(workspace, "ok.test.mjs", "process.exit(0);\n");
  must(await build(workspace, "1.1", ["a.mjs"], "ok.test.mjs"));
  must(await build(workspace, "1.2", ["b.mjs"], "ok.test.mjs"));
  if (complete) must(await build(workspace, "1", [], "ok.test.mjs"));
  return workspace;
};

/** A runner script that imports each test file path given as an argument and exits non-zero on failure. */
export const runnerScript = `import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
try {
  for (const path of process.argv.slice(2)) {
    await import(pathToFileURL(resolve(path)).href);
  }
} catch (error) {
  console.error(error);
  process.exit(1);
}
`;

/** Declare the workspace test runner in .ia/config.json using the runner script. */
export const configureRunner = async (workspace: string): Promise<void> => {
  await mkdir(join(workspace, ".ia"), { recursive: true });
  await writeFile(join(workspace, "runner.mjs"), runnerScript);
  await writeFile(
    join(workspace, ".ia", "config.json"),
    JSON.stringify({
      test_runner: { command: [process.execPath, "runner.mjs"] },
    }),
  );
};

/** The runner config body for configure: runs the runner script with node. */
export const nodeRunnerConfig = {
  command: [process.execPath, "runner.mjs"],
};
