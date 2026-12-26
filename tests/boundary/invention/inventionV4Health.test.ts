import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  aSource,
  build,
  buildWith,
  builtPair,
  must,
  ruleOf,
  service,
  twoLeaves,
  write,
} from "../../fixtures/inventionHarness.js";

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

const verdictOf = async (workspace: string) =>
  must(await service.verify({ workspace })).verification!;

it("verifies a clean invention, then flags a changed file and a corrupt log", async () => {
  const workspace = await builtPair("Verify");
  const clean = await verdictOf(workspace);
  expect(clean).toEqual({ ok: true, problems: [] });

  await write(workspace, "a.mjs", aSource.replace("x + 1", "x + 9"));
  const changed = await verdictOf(workspace);
  expect(changed.ok).toBe(false);
  expect(changed.problems.join("\n")).toContain("1.1");

  await write(workspace, "a.mjs", aSource);
  expect((await verdictOf(workspace)).ok).toBe(true);
  await appendFile(join(workspace, ".ia", "events.jsonl"), "not json\n");
  const corrupt = must(await service.verify({ workspace }));
  // A corrupt log is a CI finding, not a failed call.
  expect(corrupt.verification?.ok).toBe(false);
  expect(corrupt.verification?.problems.join(" ")).toContain(
    "event log cannot be read",
  );
});

it("verifies in isolation without touching the workspace file", async () => {
  const workspace = await twoLeaves("Isolated", ["Adult", "Other"]);
  await write(workspace, "adult.mjs", impl);
  await write(workspace, "adult.test.mjs", weak);
  const refused = await buildWith(workspace, "1.1", {
    files: ["adult.mjs"],
    script: "adult.test.mjs",
    require_mutation: { min_score: 0.6, max_mutants: 6 },
    isolate: true,
  });
  expect(ruleOf(refused)).toBe("tests_weak");
  expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);

  const accepted = must(
    await buildWith(workspace, "1.1", {
      files: ["adult.mjs"],
      script: "adult.test.mjs",
      require_red: true,
      isolate: true,
    }),
  );
  expect(accepted.build?.passed).toBe(true);
  expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);
});

it("surveys a weak leaf with a brief, in place or isolated", async () => {
  const workspace = await twoLeaves("Survey", ["Adult", "Other"]);
  await write(workspace, "adult.mjs", impl);
  await write(workspace, "adult.test.mjs", weak);
  must(await build(workspace, "1.1", ["adult.mjs"], "adult.test.mjs"));

  for (const isolate of [false, true]) {
    const surveyed = must(await service.survey({ workspace, isolate }));
    const row = surveyed.survey!.find((entry) => entry.node_id === "1.1");
    expect(row?.weak).toBe(true);
    expect(surveyed.briefs!.join("\n")).toMatch(/adult\.mjs:\d+/u);
    expect(await readFile(join(workspace, "adult.mjs"), "utf8")).toBe(impl);
  }
});
