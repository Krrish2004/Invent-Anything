import { expect, it } from "vitest";

import {
  know,
  leaf,
  must,
  put,
  readLedger,
  service,
  split,
} from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const testSource = (stem: string) =>
  [
    'import { test } from "node:test";',
    'import assert from "node:assert/strict";',
    `import { value } from "./${stem}.mjs";`,
    `test("${stem}", () => assert.equal(value, "${stem}"));`,
    "",
  ].join("\n");

const implementation = (stem: string, comment = "") =>
  `${comment}export const value = "${stem}";\n`;

const builtPair = async () => {
  const workspace = await createTestTempDirectory("rea-invention-v7-");
  must(await service.start({ workspace, name: "Batch", goal: "two parts" }));
  await split(workspace, "1", ["Alpha", "Beta"]);
  for (const [index, stem] of ["alpha", "beta"].entries()) {
    await know(workspace, `1.${index + 1}`);
    must(
      await service.decide({
        workspace,
        node_id: `1.${index + 1}`,
        decision: leaf([], { files: [`src/${stem}.mjs`] }),
      }),
    );
    await put(workspace, `src/${stem}.mjs`, implementation(stem));
    await put(workspace, `src/${stem}.test.mjs`, testSource(stem));
  }
  must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: { kind: "integration", integration: "none" },
    }),
  );
  must(
    (await service.configure({
      workspace,
      test_runner: {
        // IA puts batch.args before the test files, where node --test reads them.
        command: [process.execPath, "--test"],
        batch: {
          args: [
            "--test-reporter=junit",
            "--test-reporter-destination={report}",
          ],
          format: "junit",
        },
      },
      apply: true,
    })) as never,
  );
  for (const [index, stem] of ["alpha", "beta"].entries())
    must(
      await service.submitBuild({
        workspace,
        node_id: `1.${index + 1}`,
        files: [`src/${stem}.mjs`],
      }),
    );
  return workspace;
};

it("reverifies two stale leaves in one batched test run", async () => {
  const workspace = await builtPair();
  for (const stem of ["alpha", "beta"])
    await put(
      workspace,
      `src/${stem}.mjs`,
      implementation(stem, "// touched\n"),
    );
  const stale = must(
    await service.inspect({ workspace, view: "tree", verify_files: true }),
  );
  expect(stale.modified_nodes?.sort()).toEqual(["1.1", "1.2"]);

  const done = must(await service.reverify({ workspace, concurrency: 2 }));
  expect(done.rebuilt?.map((r) => r.passed)).toEqual([true, true]);
  expect(done.phase).toBe("complete");
  const ledger = await readLedger(workspace);
  for (const id of ["1.1", "1.2"]) {
    expect(ledger.nodes[id].build.passed).toBe(true);
    expect(ledger.nodes[id].build.batched).toBe(true);
  }
});
