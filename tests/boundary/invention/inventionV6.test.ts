import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { replayInventionEvents } from "../../../src/domain/invention/inventionEvents.js";
import { readInventionEvents } from "../../../src/invention/InventionEventLog.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  build,
  must,
  nodeRunnerConfig,
  runnerScript,
  service,
  split,
  know,
  leaf,
  write,
} from "../../fixtures/inventionHarness.js";

const readLedger = async (workspace: string) =>
  JSON.parse(await readFile(join(workspace, ".ia", "invention.json"), "utf8"));

it("adopts three chained files into a fresh workspace with no ledger (Z1)", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v6-");
  await write(workspace, "runner.mjs", runnerScript);
  await write(workspace, "a.mjs", "export const a = () => 1;\n");
  await write(
    workspace,
    "b.mjs",
    'import { a } from "./a.mjs";\nexport const b = () => a() + 1;\n',
  );
  await write(
    workspace,
    "c.mjs",
    'import { b } from "./b.mjs";\nexport const c = () => b() + 1;\n',
  );
  await write(
    workspace,
    "a.test.mjs",
    'import { a } from "./a.mjs";\nif (a() !== 1) process.exit(1);\n',
  );
  await write(
    workspace,
    "b.test.mjs",
    'import { b } from "./b.mjs";\nif (b() !== 2) process.exit(1);\n',
  );
  await write(
    workspace,
    "c.test.mjs",
    'import { c } from "./c.mjs";\nif (c() !== 3) process.exit(1);\n',
  );
  const configured = await service.configure({
    workspace,
    test_runner: nodeRunnerConfig,
    apply: true,
  });
  expect(configured.ok).toBe(true);
  expect(existsSync(join(workspace, ".ia", "invention.json"))).toBe(false);

  const adopted = must(
    await service.adopt({
      workspace,
      files: ["a.mjs", "b.mjs", "c.mjs"],
      apply: true,
    }),
  );
  expect(adopted.phase).toBe("complete");
  const ledger = await readLedger(workspace);
  const nodes = Object.values(ledger.nodes) as {
    node_id: string;
    knowledge: unknown;
    decision: { kind: string; files?: string[]; integration?: string };
    build: { passed: boolean } | null;
  }[];
  const leaves = nodes.filter((node) => node.decision.kind === "buildable");
  const splits = nodes.filter((node) => node.decision.kind === "split");
  // Small files may be grouped into one leaf by the dependency layout.
  expect(leaves.flatMap((node) => node.decision.files ?? []).sort()).toEqual([
    "a.mjs",
    "b.mjs",
    "c.mjs",
  ]);
  for (const node of leaves) {
    expect(node.knowledge).not.toBeNull();
    expect(node.build?.passed).toBe(true);
  }
  for (const node of splits) expect(node.decision.integration).toBe("none");
  expect(must(await service.verify({ workspace })).verification?.ok).toBe(true);
});

it("previews adopt on an empty workspace without writing anything (Z1)", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v6-");
  await write(workspace, "a.mjs", "export const a = 1;\n");
  await write(workspace, "a.test.mjs", "process.exit(0);\n");
  const preview = must(
    await service.adopt({ workspace, files: ["a.mjs"], apply: false }),
  );
  expect(preview.placements ?? preview.adopted).toBeDefined();
  expect(existsSync(join(workspace, ".ia", "invention.json"))).toBe(false);
});

it("detects vitest from package.json, previews, then writes on apply (Z2)", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v6-");
  await write(
    workspace,
    "package.json",
    JSON.stringify({ devDependencies: { vitest: "1" } }),
  );
  const preview = (await service.configure({
    workspace,
    detect: true,
  })) as { ok: boolean; value?: { config: any; reasons: string[] } };
  expect(preview.ok).toBe(true);
  expect(preview.value?.config.test_runner.command).toEqual([
    "npx",
    "vitest",
    "run",
  ]);
  expect(preview.value?.reasons.join(" ")).toMatch(/vitest/u);
  expect(existsSync(join(workspace, ".ia", "config.json"))).toBe(false);

  const applied = (await service.configure({
    workspace,
    detect: true,
    apply: true,
  })) as { ok: boolean };
  expect(applied.ok).toBe(true);
  const written = JSON.parse(
    await readFile(join(workspace, ".ia", "config.json"), "utf8"),
  );
  expect(written.test_runner.command).toEqual(["npx", "vitest", "run"]);
});

it("detects go test from a go.mod-only workspace (Z2)", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v6-");
  await write(workspace, "go.mod", "module example.com/m\n\ngo 1.22\n");
  const preview = (await service.configure({
    workspace,
    detect: true,
  })) as { ok: boolean; value?: { config: any } };
  expect(preview.value?.config.test_runner.command).toEqual(["go", "test"]);
});

it("tidies glue-free splits built with no files, logged as events (Z3)", async () => {
  const workspace = await createTestTempDirectory("rea-invention-v6-");
  must(await service.start({ workspace, name: "Tidy", goal: "nested" }));
  await split(workspace, "1", ["Left", "Right"]);
  await split(workspace, "1.1", ["LeftA", "LeftB"]);
  await know(workspace, "1.1.1");
  await know(workspace, "1.1.2");
  await know(workspace, "1.2");
  for (const id of ["1.1.1", "1.1.2", "1.2"])
    must(await service.decide({ workspace, node_id: id, decision: leaf([]) }));
  await write(workspace, "ok.test.mjs", "process.exit(0);\n");
  for (const id of ["1.1.1", "1.1.2", "1.2"]) {
    await write(workspace, `${id}.mjs`, "export default 1;\n");
    must(await build(workspace, id, [`${id}.mjs`], "ok.test.mjs"));
  }
  must(await build(workspace, "1.1", [], "ok.test.mjs"));
  must(await build(workspace, "1", [], "ok.test.mjs"));

  const preview = must(await service.tidy({ workspace }));
  expect([...(preview.tidied ?? [])].sort()).toEqual(["1", "1.1"]);
  const before = await readLedger(workspace);
  expect(before.nodes["1"].decision.integration).toBeUndefined();

  const applied = must(await service.tidy({ workspace, apply: true }));
  expect([...(applied.tidied ?? [])].sort()).toEqual(["1", "1.1"]);
  const ledger = await readLedger(workspace);
  expect(ledger.nodes["1"].decision.integration).toBe("none");
  expect(ledger.nodes["1.1"].decision.integration).toBe("none");
  const events = await readInventionEvents(workspace, "test");
  expect(events.ok).toBe(true);
  const replayed = replayInventionEvents(events.ok ? events.value : []);
  expect(replayed.ok ? replayed.value : undefined).toEqual(ledger);
  expect(must(await service.tidy({ workspace })).tidied).toEqual([]);
});
