import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { AnalysisInputError } from "../../../src/domain/analysisErrorCore.js";
import type { InventionResult } from "../../../src/domain/invention/inventionResults.js";
import { createInventionService } from "../../../src/composition/invention.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const sources = [{ basis: "observed" as const, reference: "engine test" }];
const accepted = (result: {
  ok: boolean;
  value?: InventionResult;
}): InventionResult => {
  expect(result.ok).toBe(true);
  return result.value!;
};
const buildable = (workspace: string, node_id: string) => ({
  workspace,
  node_id,
  decision: {
    kind: "buildable",
    interface: "default export",
    approach: "return a constant",
    test_plan: "import and check",
    estimated_loc: 3,
    depends_on: [],
  },
});

it("drives an invention to complete over real files and processes", async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const service = createInventionService();
  const know = async (node_id: string) =>
    accepted(
      await service.recordKnowledge({
        workspace,
        node_id,
        what_it_is: "a part",
        what_it_does: "works",
        sources,
      }),
    );
  const started = accepted(
    await service.start({ workspace, name: "Engine", goal: "join two parts" }),
  );
  const ledgerPath = join(workspace, ".ia", "invention.json");
  expect(JSON.parse(await readFile(ledgerPath, "utf8")).revision).toBe(
    started.revision,
  );
  await know("1");
  accepted(
    await service.decide({
      workspace,
      node_id: "1",
      decision: {
        kind: "split",
        glue: "import both",
        children: [
          { title: "Left", goal: "left part" },
          { title: "Right", goal: "right part" },
        ],
      },
    }),
  );
  for (const id of ["1.1", "1.2"]) {
    await know(id);
    accepted(await service.decide(buildable(workspace, id)));
  }
  const submit = async (node_id: string, files: string[], script: string) =>
    accepted(
      await service.submitBuild({
        workspace,
        node_id,
        files,
        test_command: [process.execPath, script],
      }),
    );
  for (const [id, name] of [
    ["1.1", "left"],
    ["1.2", "right"],
  ] as const) {
    await writeFile(
      join(workspace, `${name}.mjs`),
      `export default "${name}";\n`,
    );
    await writeFile(
      join(workspace, `${name}.test.mjs`),
      `import v from "./${name}.mjs";\nif (v !== "${name}") process.exit(1);\n`,
    );
    const built = await submit(id, [`${name}.mjs`], `${name}.test.mjs`);
    expect(built.build?.passed).toBe(true);
  }
  await writeFile(
    join(workspace, "glue.test.mjs"),
    'import l from "./left.mjs";\nimport r from "./right.mjs";\nif (l + r !== "leftright") process.exit(1);\n',
  );
  const last = await submit("1", [], "glue.test.mjs");
  expect(last.phase).toBe("complete");
  expect(JSON.parse(await readFile(ledgerPath, "utf8")).revision).toBe(
    last.revision,
  );

  await writeFile(join(workspace, "left.mjs"), 'export default "changed";\n');
  const inspected = accepted(
    await service.inspect({ workspace, verify_files: true }),
  );
  expect(inspected.modified_nodes).toContain("1.1");
  const refused = await service.submitBuild({
    workspace,
    node_id: "1",
    files: [],
    test_command: [process.execPath, "glue.test.mjs"],
  });
  expect(refused.ok).toBe(false);
  const error = refused.ok ? undefined : refused.error;
  expect(error).toBeInstanceOf(AnalysisInputError);
  const message = (error as AnalysisInputError).userMessage;
  expect(message).toContain("1.1");
  expect(message).toContain("rebuild");
});
