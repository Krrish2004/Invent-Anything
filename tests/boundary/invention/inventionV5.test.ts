import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  aSource,
  builtPair,
  configureRunner,
  leaf,
  must,
  ruleOf,
  service,
  statuses,
  twoLeaves,
  write,
} from "../../fixtures/inventionHarness.js";

const readLedger = async (workspace: string) =>
  JSON.parse(await readFile(join(workspace, ".ia", "invention.json"), "utf8"));

const aTest =
  'import { f } from "./a.mjs";\nif (f(1) !== 2) process.exit(1);\n';
const bTest = 'import v from "./b.mjs";\nif (v !== 3) process.exit(1);\n';

it("builds without test_command using the configured runner and discovered tests", async () => {
  const workspace = await twoLeaves("Runner", ["Alpha", "Beta"]);
  must(
    await service.decide({
      workspace,
      node_id: "1.1",
      decision: { kind: "reopen" },
    }),
  );
  must(
    await service.decide({
      workspace,
      node_id: "1.1",
      decision: leaf([], { files: ["a.mjs"] }),
    }),
  );
  await configureRunner(workspace);
  await write(workspace, "a.mjs", aSource);
  await write(workspace, "a.test.mjs", aTest);
  const built = must(
    await service.submitBuild({ workspace, node_id: "1.1", files: ["a.mjs"] }),
  );
  expect(built.build?.passed).toBe(true);
  const ledger = await readLedger(workspace);
  const recorded = ledger.nodes["1.1"].build;
  expect(
    recorded.test_files.map((file: { path: string }) => file.path),
  ).toEqual(["a.test.mjs"]);
  expect(recorded.test_command.at(-1)).toBe("a.test.mjs");
});

/** A built pair a.mjs (leaf 1.1) plus the new b.mjs importing it, with tests. */
const adoptable = async (name: string) => {
  const workspace = await twoLeaves(name, ["Alpha", "Beta"]);
  await configureRunner(workspace);
  await write(workspace, "a.mjs", aSource);
  await write(workspace, "a.test.mjs", aTest);
  await write(workspace, "ok.test.mjs", "process.exit(0);\n");
  await write(workspace, "c.mjs", "export default 1;\n");
  must(
    await service.submitBuild({
      workspace,
      node_id: "1.1",
      files: ["a.mjs"],
      test_command: [process.execPath, "ok.test.mjs"],
    }),
  );
  must(
    await service.submitBuild({
      workspace,
      node_id: "1.2",
      files: ["c.mjs"],
      test_command: [process.execPath, "ok.test.mjs"],
    }),
  );
  must(
    await service.submitBuild({
      workspace,
      node_id: "1",
      files: [],
      test_command: [process.execPath, "ok.test.mjs"],
    }),
  );
  await write(
    workspace,
    "b.mjs",
    'import { f } from "./a.mjs";\nexport default f(1) + 1;\n',
  );
  await write(workspace, "b.test.mjs", bTest);
  return workspace;
};

it("adopts a new file: previews without writing, then applies and builds", async () => {
  const workspace = await adoptable("Adopt");
  const before = await readLedger(workspace);
  const preview = must(await service.adopt({ workspace, files: ["b.mjs"] }));
  expect(preview.placements).toHaveLength(1);
  expect(preview.adopted?.[0]?.path).toBe("b.mjs");
  expect(preview.adopted?.[0]?.tests).toContain("b.test.mjs");
  expect(await readLedger(workspace)).toEqual(before);

  const applied = must(
    await service.adopt({ workspace, files: ["b.mjs"], apply: true }),
  );
  const leafId = applied.placements![0]!.leaf_id;
  const ledger = await readLedger(workspace);
  const node = ledger.nodes[leafId];
  expect(node.knowledge).not.toBeNull();
  expect(node.decision.kind).toBe("buildable");
  expect(node.decision.files).toEqual(["b.mjs"]);
  expect(node.build?.passed).toBe(true);
  expect((await statuses(workspace))[leafId]).toBe("complete");
  expect(applied.phase).toBe("complete");
  expect(must(await service.verify({ workspace })).verification).toEqual({
    ok: true,
    problems: [],
  });
});

/** A complete tree whose root split is glue-free and built under a runner. */
const noneTree = async (name: string) => {
  const workspace = await builtPair(name, false);
  must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: { kind: "integration", integration: "none" },
    }),
  );
  return workspace;
};

it("completes a glue-free split without its own build and heals via reverify", async () => {
  const workspace = await noneTree("None");
  expect(await statuses(workspace)).toMatchObject({
    "1": "complete",
    "1.1": "complete",
    "1.2": "complete",
  });
  const refused = await service.submitBuild({
    workspace,
    node_id: "1",
    files: [],
    test_command: [process.execPath, "ok.test.mjs"],
  });
  expect(ruleOf(refused)).toBe("not_buildable");

  await write(workspace, "a.mjs", aSource.replace("x + 1", "x + 2"));
  const tree = must(
    await service.inspect({ workspace, view: "tree", verify_files: true }),
  );
  const states = Object.fromEntries(
    tree.rows!.map((row) => [row.node_id, row.status]),
  );
  expect(states["1.1"]).toBe("stale");
  expect(states["1"]).toBe("waiting");

  const healed = must(await service.reverify({ workspace }));
  expect(healed.rebuilt!.every((row) => row.passed)).toBe(true);
  expect(healed.rebuilt!.map((row) => row.node_id)).not.toContain("1");
  expect(healed.remaining).toEqual([]);
  expect((await statuses(workspace))["1"]).toBe("complete");
  const ledger = await readLedger(workspace);
  expect(ledger.nodes["1"].build ?? null).toBeNull();
});

it("rebuilds two independent changed leaves in one concurrent reverify", async () => {
  const workspace = await builtPair("Parallel", true);
  // builtPair makes 1.2 depend on nothing in the ledger decision? Keep both leaves independent.
  await write(workspace, "a.mjs", aSource.replace("x + 1", "x + 2"));
  await write(workspace, "b.mjs", "export default 7;\n");
  const healed = must(await service.reverify({ workspace, concurrency: 2 }));
  const ids = healed.rebuilt!.map((row) => row.node_id);
  expect(ids).toEqual(expect.arrayContaining(["1.1", "1.2"]));
  expect(healed.rebuilt!.every((row) => row.passed)).toBe(true);
  expect(healed.remaining).toEqual([]);
});

it("renders the plan view as Markdown with the tree and every node", async () => {
  const workspace = await builtPair("Plan");
  const view = must(await service.inspect({ workspace, view: "plan" }));
  expect(view.plan).toContain("## Tree");
  expect(view.plan).toContain("## Nodes");
  for (const id of ["1", "1.1", "1.2"]) expect(view.plan).toContain(id);
});

it("reports JUnit with no failures when clean and a failure naming the node when changed", async () => {
  const workspace = await builtPair("Junit");
  const clean = must(await service.verify({ workspace, report: "junit" }));
  expect(clean.junit).toContain("<testsuite");
  expect(clean.junit).toMatch(/failures="0"/u);
  expect(clean.junit).not.toContain("<failure");

  await write(workspace, "a.mjs", aSource.replace("x + 1", "x + 9"));
  const dirty = must(await service.verify({ workspace, report: "junit" }));
  expect(dirty.verification?.ok).toBe(false);
  expect(dirty.junit).toContain("<failure");
  expect(dirty.junit).toContain("1.1");
});
