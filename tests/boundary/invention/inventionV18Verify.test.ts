import { rm } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildable,
  buildLeaf,
  cli,
  decide,
  know,
  put,
  run,
  startNode,
} from "../../fixtures/inventionV18Cli.js";

const FAILING = `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("stray leftover check", () => assert.equal(1, 2));\n`;

/** A one-leaf invention built and passing, with an unowned failing test beside it. */
const withStray = async () => {
  const workspace = await startNode("rea-invention-v18-verify-");
  await know(workspace, "1");
  await decide(
    workspace,
    "1",
    buildable(["src/alpha.mjs", "src/alpha.test.mjs"]),
  );
  await buildLeaf(workspace, "1", "alpha");
  await put(workspace, "src/stray.test.mjs", FAILING);
  return workspace;
};

describe("verify_invention through the CLI (P1, P2)", () => {
  it("fails the whole suite, names the failing test and lists the stray file", async () => {
    const workspace = await withStray();
    const { exitCode, json } = await run("verify-invention", {
      workspace,
      whole_suite: true,
    });
    expect(exitCode).not.toBe(0);
    expect(json.verification.ok).toBe(false);
    expect(json.whole_suite.passed).toBe(false);
    const problems = (json.verification.problems as string[]).join("\n");
    expect(problems).toContain("stray leftover check");
    expect(problems).toMatch(/✖ stray leftover check/u);
    expect(json.verification.unowned_files).toContain("src/stray.test.mjs");
  }, 300_000);

  it("passes once the stray file is removed", async () => {
    const workspace = await withStray();
    await rm(join(workspace, "src", "stray.test.mjs"));
    const { exitCode, json } = await run("verify-invention", {
      workspace,
      whole_suite: true,
    });
    expect(exitCode).toBe(0);
    expect(json.verification.ok).toBe(true);
    expect(json.whole_suite.passed).toBe(true);
    expect(json.verification.unowned_files ?? []).toEqual([]);
  }, 300_000);

  it("runs nothing without whole_suite, so ok depends on the digests", async () => {
    const workspace = await withStray();
    const json = await cli("verify-invention", { workspace });
    expect(json.verification.ok).toBe(true);
    expect(json.whole_suite).toBeUndefined();
    expect(json.verification.unowned_files).toContain("src/stray.test.mjs");
  }, 300_000);
});
