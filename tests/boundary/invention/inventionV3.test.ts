import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { expect, it } from "vitest";

import {
  build,
  buildWith,
  must,
  ruleOf,
  service,
  statuses,
  twoLeaves,
  write,
} from "../../fixtures/inventionHarness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

it("gathers knowledge from a real archive and applies it", async () => {
  const workspace = await createTestTempDirectory("rea-invention-gather-");
  const target = join(workspace, "sample.zip");
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add("hello.txt", new TextReader("hello from the archive"));
  await writer.add("lib/data.json", new TextReader('{"answer":42}'));
  await writeFile(target, await writer.close());
  must(await service.start({ workspace, name: "Gather", goal: "learn zip" }));

  const draft = must(await service.gather({ workspace, node_id: "1", target }));
  await stat(join(workspace, ".ia", "evidence", "1.json"));
  expect(draft.gathered!.records).toBeGreaterThanOrEqual(1);
  const cited = draft.gathered!.draft.sources.filter(
    (source) => "evidence_id" in source && source.evidence_id !== undefined,
  );
  expect(cited.length).toBeGreaterThanOrEqual(1);

  must(await service.gather({ workspace, node_id: "1", target, apply: true }));
  const node = must(
    await service.inspect({ workspace, view: "node", node_id: "1" }),
  );
  expect(node.detail!.node.knowledge).not.toBeNull();
  expect(node.detail!.node.knowledge!.sources.length).toBeGreaterThanOrEqual(1);
});

const impl = `export function isAdult(age, member) {
  if (age >= 18 && member) {
    return true;
  }
  return false;
}
`;
const weak = `import * as m from "./adult.mjs";
if (typeof m.isAdult !== "function") process.exit(1);
`;
const strong = `import { isAdult } from "./adult.mjs";
if (isAdult(18, true) !== true) process.exit(1);
if (isAdult(17, true) !== false) process.exit(1);
if (isAdult(40, false) !== false) process.exit(1);
`;

it("refuses weak tests under a mutation check and accepts strong ones", async () => {
  const workspace = await twoLeaves("Mutants", ["Adult", "Other"]);
  await write(workspace, "adult.mjs", impl);
  await write(workspace, "adult.test.mjs", weak);
  const mutation = { require_mutation: { min_score: 0.6, max_mutants: 6 } };
  const refused = await buildWith(workspace, "1.1", {
    files: ["adult.mjs"],
    script: "adult.test.mjs",
    ...mutation,
  });
  expect(ruleOf(refused)).toBe("tests_weak");
  expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);

  await write(workspace, "adult.test.mjs", strong);
  const built = must(
    await buildWith(workspace, "1.1", {
      files: ["adult.mjs"],
      script: "adult.test.mjs",
      ...mutation,
    }),
  );
  expect(built.build?.passed).toBe(true);
  expect(built.build?.mutation?.mutants).toBeGreaterThanOrEqual(3);
  expect(built.build?.mutation?.killed).toBe(built.build?.mutation?.mutants);
  const ledger = JSON.parse(
    await readFile(join(workspace, ".ia", "invention.json"), "utf8"),
  );
  expect(ledger.nodes["1.1"].build.mutation).toEqual(built.build?.mutation);
  expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);
});

const lib = (body: string, params = "x") =>
  `export function f(${params}) {\n  return ${body};\n}\n`;
const usesTest = (name: string, call: string, expected: string) =>
  `import { f } from "./${name}.mjs";\nif (f${call} !== ${expected}) process.exit(1);\n`;

it("keeps a dependent complete across a body change but not a signature change", async () => {
  const workspace = await twoLeaves("Cutoff", ["Alpha", "Beta"], ["1.1"]);
  await write(workspace, "a.mjs", lib("x + 1"));
  await write(workspace, "a.test.mjs", usesTest("a", "(1)", "2"));
  must(await build(workspace, "1.1", ["a.mjs"], "a.test.mjs"));
  await write(
    workspace,
    "b.mjs",
    'import { f } from "./a.mjs";\nexport default f(1) + 1;\n',
  );
  await write(
    workspace,
    "b.test.mjs",
    'import v from "./b.mjs";\nif (v !== 3) process.exit(1);\n',
  );
  must(await build(workspace, "1.2", ["b.mjs"], "b.test.mjs"));
  await write(
    workspace,
    "glue.test.mjs",
    'import "./a.test.mjs";\nimport "./b.test.mjs";\n',
  );
  must(await build(workspace, "1", [], "glue.test.mjs"));
  expect(await statuses(workspace)).toMatchObject({
    "1": "complete",
    "1.1": "complete",
    "1.2": "complete",
  });

  await write(workspace, "a.mjs", lib("1 + x"));
  must(await build(workspace, "1.1", ["a.mjs"], "a.test.mjs"));
  expect(await statuses(workspace)).toMatchObject({
    "1": "ready_to_build",
    "1.1": "complete",
    "1.2": "complete",
  });

  await write(workspace, "a.mjs", lib("x + y", "x, y = 1"));
  must(await build(workspace, "1.1", ["a.mjs"], "a.test.mjs"));
  expect((await statuses(workspace))["1.2"]).toBe("ready_to_build");
});

const lines = (count: number): string =>
  Array.from({ length: count }, (_, i) => `export const v${i} = ${i};`).join(
    "\n",
  ) + "\n";

it("accepts a spilled leaf and refuses one over the hard limit", async () => {
  const workspace = await twoLeaves("Spill", ["Big", "Huge"], [], 120);
  await write(workspace, "big.mjs", lines(150));
  await write(workspace, "ok.test.mjs", "process.exit(0);\n");
  const spilled = must(
    await build(workspace, "1.1", ["big.mjs"], "ok.test.mjs"),
  );
  expect(spilled.build?.spilled).toBe(true);
  expect(spilled.build?.passed).toBe(true);

  await write(workspace, "huge.mjs", lines(245));
  const refused = await build(workspace, "1.2", ["huge.mjs"], "ok.test.mjs");
  expect(ruleOf(refused)).toBe("loc_limit");
});
