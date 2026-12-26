import { rm } from "node:fs/promises";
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

const leaves = async () => {
  const workspace = await startNode("rea-invention-v18-survey-");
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
  await buildLeaf(workspace, "1.1", "alpha");
  await buildLeaf(workspace, "1.2", "beta");
  return workspace;
};

const BROKEN_TEST = `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("broken now", () => assert.equal(1, 2));\n`;

const surveyed = async (break_alpha: (workspace: string) => Promise<void>) => {
  const workspace = await leaves();
  await break_alpha(workspace);
  const json = await cli("survey-invention-tests", { workspace });
  const rows = json.survey as Array<Record<string, any>>;
  return {
    alpha: rows.find((row) => row.node_id === "1.1"),
    beta: rows.find((row) => row.node_id === "1.2"),
    limitations: (json.limitations ?? []) as string[],
  };
};

describe("survey_invention_tests through the CLI (P3)", () => {
  it("survives a leaf whose recorded test fails at baseline", async () => {
    const { alpha, beta, limitations } = await surveyed((workspace) =>
      put(workspace, "src/alpha.test.mjs", BROKEN_TEST),
    );
    expect(alpha).toMatchObject({ score: null, weak: true });
    expect(typeof beta?.score).toBe("number");
    expect(beta?.mutants).toBeGreaterThan(0);
    expect(limitations.join("\n")).toContain("1.1");
  }, 300_000);

  it("survives a leaf whose source file is gone", async () => {
    const { alpha, beta, limitations } = await surveyed((workspace) =>
      rm(join(workspace, "src", "alpha.mjs")),
    );
    expect(alpha).toMatchObject({ score: null, weak: true });
    expect(typeof beta?.score).toBe("number");
    expect(limitations.join("\n")).toContain("1.1");
  }, 300_000);
});
