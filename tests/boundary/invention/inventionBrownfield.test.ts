import { execFileSync } from "node:child_process";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { AnalysisInputError } from "../../../src/domain/analysisErrorCore.js";
import type { InventionResult } from "../../../src/domain/invention/inventionResults.js";
import { createInventionService } from "../../../src/composition/invention.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const sources = [{ basis: "observed" as const, reference: "brownfield test" }];
const accepted = (result: {
  ok: boolean;
  value?: InventionResult;
}): InventionResult => {
  expect(result.ok).toBe(true);
  return result.value!;
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Brownfield Test",
      "-c",
      "user.email=brownfield@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  ).trim();

const makeLeaf = async (workspace: string) => {
  const service = createInventionService();
  const started = await service.start({
    workspace,
    name: "Brownfield",
    goal: "extend an existing module",
  });
  accepted(started);
  accepted(
    await service.recordKnowledge({
      workspace,
      node_id: "1",
      what_it_is: "an existing module",
      what_it_does: "exports a constant",
      sources,
    }),
  );
  accepted(
    await service.decide({
      workspace,
      node_id: "1",
      decision: {
        kind: "buildable",
        interface: "export double from lib.mjs",
        approach: "append an export to the existing file",
        test_plan: "import double and check it",
        estimated_loc: 5,
        depends_on: [],
      },
    }),
  );
  return service;
};

const writeEditedFiles = async (workspace: string) => {
  await appendFile(
    join(workspace, "lib.mjs"),
    "\nexport const double = (value) => {\n  return value * 2;\n};\nexport const triple = (value) => value * 3;\n\n",
  );
  await writeFile(
    join(workspace, "lib.test.mjs"),
    'import { double } from "./lib.mjs";\nif (double(2) !== 4) process.exit(1);\n',
  );
};

it("builds a leaf by editing a tracked file and measures the added lines", async () => {
  const workspace = await createTestTempDirectory("rea-brownfield-");
  git(workspace, "init", "--quiet");
  await writeFile(
    join(workspace, "lib.mjs"),
    "export const one = 1;\nexport const two = 2;\nexport const three = 3;\n",
  );
  git(workspace, "add", "lib.mjs");
  git(workspace, "commit", "--quiet", "-m", "initial");
  const head = git(workspace, "rev-parse", "HEAD");

  const service = await makeLeaf(workspace);
  const ledgerPath = join(workspace, ".ia", "invention.json");
  const before = JSON.parse(await readFile(ledgerPath, "utf8"));
  expect(before.base_commit).toBe(head);

  await writeEditedFiles(workspace);
  const built = accepted(
    await service.submitBuild({
      workspace,
      node_id: "1",
      files: [],
      edited_files: ["lib.mjs"],
      test_command: [process.execPath, "lib.test.mjs"],
    }),
  );
  expect(built.build?.passed).toBe(true);
  expect(built.phase).toBe("complete");

  const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
  expect(ledger.base_commit).toBe(head);
  const build = ledger.nodes["1"].build;
  expect(build.passed).toBe(true);
  expect(build.files).toHaveLength(1);
  expect(build.files[0]).toMatchObject({
    path: "lib.mjs",
    loc: 4,
    measure: "diff",
  });
  expect(build.loc).toBe(4);
});

it("refuses edited_files when the workspace is not a git repository", async () => {
  const workspace = await createTestTempDirectory("rea-brownfield-nogit-");
  await writeFile(join(workspace, "lib.mjs"), "export const one = 1;\n");

  const service = await makeLeaf(workspace);
  const ledgerPath = join(workspace, ".ia", "invention.json");
  expect(
    JSON.parse(await readFile(ledgerPath, "utf8")).base_commit,
  ).toBeUndefined();

  await writeEditedFiles(workspace);
  const refused = await service.submitBuild({
    workspace,
    node_id: "1",
    files: [],
    edited_files: ["lib.mjs"],
    test_command: [process.execPath, "lib.test.mjs"],
  });
  expect(refused.ok).toBe(false);
  const error = refused.ok ? undefined : refused.error;
  expect(error).toBeInstanceOf(AnalysisInputError);
  const message = (error as AnalysisInputError).userMessage;
  expect(message).toContain("no base commit");
  expect(message).toContain("files");
  expect(
    JSON.parse(await readFile(ledgerPath, "utf8")).nodes["1"].build,
  ).toBeNull();
});
