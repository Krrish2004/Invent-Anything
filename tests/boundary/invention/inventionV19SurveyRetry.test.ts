import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildable,
  buildLeaf,
  cli,
  decide,
  put,
  splitRoot,
  startNode,
} from "../../fixtures/inventionV18Cli.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const PASSED_ON_RETRY =
  "Node 1.1's baseline failed while surveying with concurrency 2 and passed on a retry on its own.";

/** The alpha leaf's tests; one fails exactly once: with the marker file absent it creates the file and fails. */
const flakyTest = (marker: string) =>
  [
    'import { test } from "node:test";',
    'import assert from "node:assert/strict";',
    'import { existsSync, writeFileSync } from "node:fs";',
    'import { inc, name } from "./alpha.mjs";',
    `const marker = ${JSON.stringify(marker)};`,
    'test("name", () => assert.equal(name, "alpha"));',
    'test("inc", () => assert.equal(inc(1), 2));',
    'test("fails once while the marker is absent", () => {',
    "  if (existsSync(marker)) return;",
    '  writeFileSync(marker, "ran");',
    '  assert.fail("the marker was absent");',
    "});",
    "",
  ].join("\n");

/** Two built leaves; the tests of 1.1 pass at build time because the marker file exists then. */
const leaves = async (marker: string) => {
  const workspace = await startNode("rea-invention-v19-survey-retry-");
  await splitRoot(workspace);
  await decide(
    workspace,
    "1.1",
    buildable(["src/alpha.mjs", "src/alpha.test.mjs"]),
  );
  await decide(
    workspace,
    "1.2",
    buildable(["src/beta.mjs", "src/beta.test.mjs"]),
  );
  await put(
    workspace,
    "src/alpha.mjs",
    'export const name = "alpha";\nexport const inc = (n) => n + 1;\n',
  );
  await put(workspace, "src/alpha.test.mjs", flakyTest(marker));
  const built = await cli("submit-invention-build", {
    workspace,
    node_id: "1.1",
    files: ["src/alpha.mjs"],
    test_files: ["src/alpha.test.mjs"],
    test_command: [process.execPath, "--test", "src/alpha.test.mjs"],
  });
  expect(built.build?.passed, JSON.stringify(built.build)).toBe(true);
  await buildLeaf(workspace, "1.2", "beta");
  return workspace;
};

describe("survey_invention_tests retry under load through the CLI (v19 P7)", () => {
  it("retries a leaf whose baseline failed once beside another leaf and says the retry passed", async () => {
    const outside = await createTestTempDirectory(
      "rea-invention-v19-survey-flag-",
    );
    const marker = join(outside, "alpha-ran");
    await writeFile(marker, "built");
    const workspace = await leaves(marker);
    await rm(marker);
    // The sandboxes stay in the test's own folder; this machine's free disk and memory do not decide the outcome.
    const json = await cli(
      "survey-invention-tests",
      { workspace, concurrency: 2, isolate: true },
      {
        REA_IA_SANDBOX_DIR: join(outside, "sandboxes"),
        REA_IA_SANDBOX_RESERVE_MB: "0",
        REA_IA_MIN_FREE_MB: "0",
      },
    );
    const rows = json.survey as Array<Record<string, any>>;
    for (const id of ["1.1", "1.2"]) {
      const row = rows.find((candidate) => candidate.node_id === id);
      expect(typeof row?.score, id).toBe("number");
      expect(row?.mutants, id).toBeGreaterThan(0);
    }
    expect(json.limitations).toContain(PASSED_ON_RETRY);
    // The failed first attempt is not journaled; the retry journals the node once, with its score.
    const text = await readFile(join(workspace, ".ia", "survey.jsonl"), "utf8");
    const journaled = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { node_id: string; mutants: number });
    const alpha = journaled.filter((row) => row.node_id === "1.1");
    expect(alpha).toHaveLength(1);
    expect(alpha[0]?.mutants).toBeGreaterThan(0);
  }, 300_000);
});
