import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  build,
  know,
  leaf,
  must,
  ruleOf,
  service,
  split,
  statuses,
  twoLeaves,
  write,
} from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const filler =
  "\n" +
  Array.from({ length: 70 }, (_, i) => `export const pad${i} = ${i};`).join(
    "\n",
  ) +
  "\n";
const pyFiller =
  Array.from({ length: 70 }, (_, i) => `PAD${i} = ${i}`).join("\n") + "\n";
const okTest = "process.exit(0);\n";

/** Build the two leaves of a `twoLeaves` workspace, the second importing the first. */
const buildBoth = async (workspace: string, complete: boolean) => {
  await write(workspace, "a.mjs", 'export default "a";\n');
  await write(
    workspace,
    "b.mjs",
    'import a from "./a.mjs";\nexport default a + "b";\n',
  );
  await write(workspace, "ok.test.mjs", okTest);
  must(await build(workspace, "1.1", ["a.mjs"], "ok.test.mjs"));
  if (!complete) return;
  must(await build(workspace, "1.2", ["b.mjs"], "ok.test.mjs"));
  must(await build(workspace, "1", [], "ok.test.mjs"));
};

it("returns waves in order and a Markdown report after a partial build", async () => {
  const workspace = await twoLeaves("Waveform", ["Alpha", "Beta"], ["1.1"]);
  const before = must(await service.inspect({ workspace, view: "waves" }));
  expect(before.waves!.map((wave) => wave.node_ids)).toEqual([
    ["1.1"],
    ["1.2"],
    ["1"],
  ]);
  await buildBoth(workspace, false);
  const after = must(await service.inspect({ workspace, view: "waves" }));
  expect(after.waves!.map((wave) => wave.wave)).toEqual([1, 2]);
  expect(after.waves!.map((wave) => wave.node_ids)).toEqual([["1.2"], ["1"]]);

  const report = must(await service.inspect({ workspace, view: "report" }));
  expect(report.report).toContain("Waveform");
  expect(report.report).toContain("## Tree");
  expect(report.report).toContain("## History");
});

it("proposes a dependency-ordered tree over mixed TypeScript and Python", async () => {
  const workspace = await createTestTempDirectory("rea-invention-propose-");
  must(await service.start({ workspace, name: "Proposed", goal: "port it" }));
  const src = join(workspace, "source");
  await mkdir(join(src, "pkg"), { recursive: true });
  await write(src, "a.ts", "export const a = 1;\n" + filler);
  await write(
    src,
    "b.ts",
    'import { a } from "./a.js";\nexport const b = a + 1;\n' + filler,
  );
  await write(
    src,
    "c.ts",
    'import { b } from "./b.js";\nexport const c = b + 1;\n' + filler,
  );
  await write(src, "pkg/__init__.py", "");
  await write(src, "pkg/util.py", "def x():\n    return 1\n" + pyFiller);
  await write(
    src,
    "main.py",
    "from pkg.util import x\n\nprint(x())\n" + pyFiller,
  );

  const proposed = must(
    await service.propose({
      workspace,
      source_dir: src,
      strategy: "dependency",
    }),
  );
  const nodes = proposed.proposal!;
  const leaves = nodes.filter((node) => node.kind === "buildable");
  expect(leaves.length).toBeGreaterThanOrEqual(2);
  const seen = new Set<string>();
  for (const node of leaves) {
    for (const dep of node.depends_on ?? []) expect(seen.has(dep)).toBe(true);
    seen.add(node.node_id);
  }
  expect(leaves.some((node) => (node.depends_on ?? []).length > 0)).toBe(true);

  must(
    await service.propose({
      workspace,
      source_dir: src,
      strategy: "dependency",
      apply: true,
    }),
  );
  const ledger = JSON.parse(
    await readFile(join(workspace, ".ia", "invention.json"), "utf8"),
  );
  const decided = Object.values<{ decision?: Record<string, unknown> }>(
    ledger.nodes,
  )
    .map((node) => node.decision)
    .filter((decision) => decision?.kind === "buildable");
  expect(decided.length).toBe(leaves.length);
  for (const decision of decided) {
    expect((decision!.files as string[]).length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(decision!.depends_on)).toBe(true);
  }
  expect(decided.some((d) => (d!.depends_on as string[]).length > 0)).toBe(
    true,
  );
});

it("publishes a complete invention and finds its leaf in the catalog", async () => {
  const workspace = await twoLeaves("Zoo", ["Zebra", "Aardvark"], ["1.1"]);
  await buildBoth(workspace, true);
  const catalogDir = await createTestTempDirectory("rea-invention-catalog-");
  const catalog = join(catalogDir, "catalog.jsonl");
  const published = must(await service.publish({ workspace, catalog }));
  expect(published.published).toBeGreaterThanOrEqual(1);
  const found = await service.searchCatalog({ catalog, query: "zebra" });
  expect(found.ok).toBe(true);
  const matches = (found as { value: { catalog_matches: { title: string }[] } })
    .value.catalog_matches;
  expect(matches[0]?.title).toBe("Zebra");
});

/** Root split into leaf 1.1 and a split 1.2 holding independent leaves 1.2.1 and 1.2.2, all built. */
const swapTree = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-swap-");
  must(await service.start({ workspace, name: "Swap", goal: "swap parts" }));
  await split(workspace, "1", ["First", "Second"]);
  await split(workspace, "1.2", ["Left", "Right"]);
  for (const id of ["1.1", "1.2.1", "1.2.2"]) {
    await know(workspace, id);
    must(await service.decide({ workspace, node_id: id, decision: leaf([]) }));
  }
  await write(workspace, "ok.test.mjs", okTest);
  for (const [id, name] of [
    ["1.1", "first"],
    ["1.2.1", "left"],
    ["1.2.2", "right"],
  ] as const) {
    await write(workspace, `${name}.mjs`, `export default "${name}";\n`);
    must(await build(workspace, id, [`${name}.mjs`], "ok.test.mjs"));
  }
  return workspace;
};

it("refuses a swap that points a dependency forward and keeps builds on a legal one", async () => {
  const forward = await twoLeaves("Forward", ["Early", "Late"], ["1.1"]);
  const refused = await service.decide({
    workspace: forward,
    node_id: "1.1",
    decision: { kind: "swap", with: "1.2" },
  });
  expect(ruleOf(refused)).toBe("tree_order");

  const workspace = await swapTree();
  must(
    await service.decide({
      workspace,
      node_id: "1.2.1",
      decision: { kind: "swap", with: "1.2.2" },
    }),
  );
  expect(await statuses(workspace)).toMatchObject({
    "1.1": "complete",
    "1.2.1": "complete",
    "1.2.2": "complete",
  });
  const ledger = JSON.parse(
    await readFile(join(workspace, ".ia", "invention.json"), "utf8"),
  );
  expect(ledger.nodes["1.2.1"].title).toBe("Right");
  expect(ledger.nodes["1.2.1"].build.files[0].path).toBe("right.mjs");
});
