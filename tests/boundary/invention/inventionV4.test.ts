import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { replayInventionEvents } from "../../../src/domain/invention/inventionEvents.js";
import { readInventionEvents } from "../../../src/invention/InventionEventLog.js";
import {
  aSource,
  build,
  builtPair,
  know,
  leaf,
  must,
  ruleOf,
  service,
  split,
  statuses,
  write,
} from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const cSource = `/** The doubling helper for alpha values. */
import { f } from "./a.mjs";

/**
 * Doubles the alpha value. It then returns it.
 */
export function doubleIt(x) {
  return f(x) * 2;
}
`;

const readLedger = async (workspace: string) =>
  JSON.parse(await readFile(join(workspace, ".ia", "invention.json"), "utf8"));

const extended = async (name: string) => {
  const workspace = await builtPair(name);
  await write(workspace, "c.mjs", cSource);
  return workspace;
};

it("previews and applies a placement after the file's dependency, replayable", async () => {
  const workspace = await extended("Extend");
  const before = await readLedger(workspace);
  const preview = must(await service.extend({ workspace, files: ["c.mjs"] }));
  expect(preview.placements).toHaveLength(1);
  expect(preview.placements![0]).toMatchObject({
    path: "c.mjs",
    anchor: "1.1",
    side: "after",
  });
  expect(await readLedger(workspace)).toEqual(before);

  const applied = must(
    await service.extend({ workspace, files: ["c.mjs"], apply: true }),
  );
  const leafId = applied.placements![0]!.leaf_id;
  const ledger = await readLedger(workspace);
  expect(ledger.nodes[leafId].title).toBe("C");
  expect(ledger.nodes["1.1"].decision.kind).toBe("split");
  expect(ledger.nodes[leafId].knowledge).toBeNull();
  const states = await statuses(workspace);
  expect(states[leafId]).toBe("needs_knowledge");
  const kept = Object.values<{
    title: string;
    build: { files: { path: string }[] } | null;
  }>(ledger.nodes).find((node) => node.title === "Alpha");
  expect(kept?.build?.files[0]?.path).toBe("a.mjs");
  expect(
    states[
      Object.keys(ledger.nodes).find(
        (id) => ledger.nodes[id].title === "Alpha",
      )!
    ],
  ).toBe("complete");

  const events = await readInventionEvents(workspace, "test");
  expect(events.ok).toBe(true);
  const replayed = replayInventionEvents(events.ok ? events.value : []);
  expect(replayed.ok ? replayed.value : undefined).toEqual(ledger);
});

it("drafts a new leaf's knowledge from its source file", async () => {
  const workspace = await extended("Gather");
  const applied = must(
    await service.extend({ workspace, files: ["c.mjs"], apply: true }),
  );
  const node_id = applied.placements![0]!.leaf_id;
  const drafted = must(
    await service.gather({ workspace, node_id, source: "c.mjs", apply: true }),
  );
  const draft = drafted.gathered!.draft;
  expect(draft.what_it_does).toContain("doubleIt");
  expect(draft.what_it_does).toContain("Doubles the alpha value.");
  expect(draft.how_it_works).toContain("Alpha");
  expect(draft.sources.length).toBeGreaterThanOrEqual(1);
  for (const source of draft.sources) expect(source.basis).toBe("observed");
  expect(draft.sources.map((source) => source.reference)).toContain("c.mjs");
  const ledger = await readLedger(workspace);
  expect(ledger.nodes[node_id].knowledge.what_it_does).toContain("doubleIt");
});

it("marks a changed node stale and reverifies it to completion", async () => {
  const workspace = await builtPair("Stale");
  await write(workspace, "a.mjs", aSource.replace("x + 1", "x + 2"));
  const seen = must(await service.inspect({ workspace, verify_files: true }));
  expect(seen.ready_to_build).toContain("1.1");
  const tree = must(
    await service.inspect({ workspace, view: "tree", verify_files: true }),
  );
  expect(tree.rows!.find((row) => row.node_id === "1.1")?.status).toBe("stale");

  const healed = must(await service.reverify({ workspace }));
  expect(healed.rebuilt!.map((row) => row.node_id)).toContain("1.1");
  expect(healed.rebuilt!.every((row) => row.passed)).toBe(true);
  expect(healed.remaining).toEqual([]);
  expect(healed.phase).toBe("complete");
  expect(await statuses(workspace)).toMatchObject({
    "1": "complete",
    "1.1": "complete",
    "1.2": "complete",
  });
});

it("reuses a catalog entry unchanged and refuses a drifted copy", async () => {
  const origin = await builtPair("Origin");
  const catalog = join(
    await createTestTempDirectory("rea-invention-v4-catalog-"),
    "catalog.jsonl",
  );
  must(await service.publish({ workspace: origin, catalog }));
  const entries = (await readFile(catalog, "utf8"))
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { entry_id: string; title: string });
  const entry_id = entries.find((entry) => entry.title === "Alpha")!.entry_id;

  const reusing = async (text: string) => {
    const workspace = await createTestTempDirectory("rea-invention-v4-reuse-");
    must(await service.start({ workspace, name: "Reuse", goal: "vendor it" }));
    await split(workspace, "1", ["Vendored", "Other"]);
    await know(workspace, "1.1");
    must(
      await service.decide({
        workspace,
        node_id: "1.1",
        decision: {
          ...leaf([], { files: ["a.mjs"] }),
          reuses: { catalog, entry_id },
        },
      }),
    );
    await know(workspace, "1.2");
    must(
      await service.decide({ workspace, node_id: "1.2", decision: leaf([]) }),
    );
    await write(workspace, "a.mjs", text);
    await write(workspace, "ok.test.mjs", "process.exit(0);\n");
    return build(workspace, "1.1", ["a.mjs"], "ok.test.mjs");
  };
  const accepted = must(await reusing(aSource));
  expect(accepted.build?.passed).toBe(true);
  expect(accepted.build?.reused_from).toBeDefined();
  expect(ruleOf(await reusing(aSource.replace("x + 1", "x + 3")))).toBe(
    "catalog_drift",
  );
});

it("reports calibrated estimate ratios by language after three builds", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v4-ratio-");
  must(await service.start({ workspace, name: "Ratio", goal: "three parts" }));
  await split(workspace, "1", ["First", "Second"]);
  await split(workspace, "1.2", ["Left", "Right"]);
  await write(workspace, "ok.test.mjs", "process.exit(0);\n");
  const parts = [
    ["1.1", "first"],
    ["1.2.1", "left"],
    ["1.2.2", "right"],
  ] as const;
  for (const [id] of parts) {
    await know(workspace, id);
    must(await service.decide({ workspace, node_id: id, decision: leaf([]) }));
  }
  for (const [id, name] of parts) {
    await write(workspace, `${name}.mjs`, `export default "${name}";\n`);
    must(await build(workspace, id, [`${name}.mjs`], "ok.test.mjs"));
  }
  const view = must(await service.inspect({ workspace }));
  const ratios = view.progress.estimate_ratios!;
  expect(ratios.overall).not.toBeNull();
  const languages = Object.keys(ratios.by_language);
  expect(
    languages.some((key) => key.includes("mjs") || key.includes("js")),
  ).toBe(true);
});
