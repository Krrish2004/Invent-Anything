import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { put } from "./inventionV18Cli.js";

const entrypoint = fileURLToPath(
  new URL("../../scripts/ia.mjs", import.meta.url),
);
const runFile = promisify(execFile);

/** Run the compiled CLI with host tools on PATH and no inherited credentials. */
export const runV23Cli = async (
  workspace: string,
  command: string,
  input: object = {},
): Promise<unknown> => {
  const { stdout } = await runFile(
    process.execPath,
    [entrypoint, command, JSON.stringify({ workspace, ...input }), "--json"],
    {
      cwd: workspace,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env["SystemRoot"],
        REA_LOG_LEVEL: "silent",
        REA_IA_MIN_FREE_MB: "0",
      },
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    },
  ).catch((error: unknown) => {
    if (error instanceof Error && "stdout" in error)
      throw new Error(`${command}: ${error.message}\n${String(error.stdout)}`, {
        cause: error,
      });
    throw error;
  });
  return JSON.parse(stdout);
};

export const readWorkspace = (workspace: string, path: string) =>
  readFile(join(workspace, path), "utf8");

export const pairPath = "src/pair.mjs";
export const testPath = "src/pair.test.mjs";
export const pairSource = "export const pair = () => [1, 2];\n";
export const weakTest = [
  'import { test } from "node:test";',
  'import assert from "node:assert/strict";',
  'import { pair } from "./pair.mjs";',
  'test("first value", () => assert.equal(pair()[0], 1));',
  "",
].join("\n");
export const strongTest = `${weakTest}test("second value", () => assert.equal(pair()[1], 2));\n`;
export const testCommand = [process.execPath, "--test", testPath];
export const pairKnowledge = {
  what_it_is: "A function returning a pair of integers.",
  what_it_does: "Returns 1 followed by 2.",
  sources: [{ basis: "observed", reference: "Fixture goal" }],
};
export const pairDecision = {
  kind: "buildable",
  interface: "pair() returns [1, 2]",
  approach: "Return a pair literal.",
  test_plan: "Check the values with the adjacent Node test.",
  test_command: testCommand,
  estimated_loc: 5,
  depends_on: [],
  files: [pairPath, testPath],
};
export const judgeApproach =
  "Return the two integers in order from one function.";
export const blockerSummary = "The second value must be 2.";

// Explicit Node commands exercise the same brief, answer, and cost files as the presets.
const fixtureSource = `
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const [, , role, briefPath] = process.argv;
const name = basename(briefPath, ".md");
const brief = readFileSync(briefPath, "utf8");
const base = briefPath.slice(0, -3);
const pairPath = ${JSON.stringify(pairPath)};
const testPath = ${JSON.stringify(testPath)};
const correct = ${JSON.stringify(pairSource)};
const wrong = "export const pair = () => [1, 3];\\n";
const finding = {
  severity: "blocker",
  summary: ${JSON.stringify(blockerSummary)},
  evidence: "The goal requires [1, 2] and the implementation returns [1, 3].",
  file: pairPath,
  line: 1,
};

function cost(usd) {
  writeFileSync(base + ".cost.json", JSON.stringify({
    usd, runs: 1, input_tokens: 8, output_tokens: 4,
  }));
}

function answer(body, usd) {
  writeFileSync(base + ".answer.json", JSON.stringify(body));
  cost(usd);
}

switch (role) {
  case "planner": {
    const candidate = /^panel-1-([123])$/.exec(name);
    assert.ok(candidate || name === "judge-1", name);
    const seat = candidate?.[1];
    const knowledge = ${JSON.stringify(pairKnowledge)};
    const decision = ${JSON.stringify(pairDecision)};
    decision.approach = candidate ? "Candidate approach " + seat : ${JSON.stringify(judgeApproach)};
    if (seat === "3") decision.estimated_loc = -1;
    answer({ knowledge, decision }, 0.125);
    break;
  }
  case "builder":
    assert.equal(name, "1");
    mkdirSync("src", { recursive: true });
    writeFileSync(pairPath, brief.includes(finding.summary) ? correct : wrong);
    writeFileSync(testPath, ${JSON.stringify(weakTest)});
    cost(0.25);
    break;
  case "reviewer": {
    assert.ok(name === "review-1-contract" || name === "refute-1", name);
    const ledger = JSON.parse(readFileSync(".ia/invention.json", "utf8"));
    assert.equal(ledger.nodes["1"].build, null);
    const actual = readFileSync(pairPath, "utf8");
    const findings = actual === wrong ? [finding] : [];
    if (name === "refute-1") {
      assert.equal(actual, wrong);
      assert.ok(brief.includes(finding.summary));
      findings[0] = { ...finding, claim: 1 };
    }
    answer({ findings }, 0.0625);
    break;
  }
  case "strengthen":
    assert.equal(name, "1");
    assert.match(brief, /Strengthen the tests of node 1/);
    assert.ok(brief.includes("n->n+1"));
    writeFileSync(testPath, ${JSON.stringify(strongTest)});
    writeFileSync(pairPath, wrong);
    cost(0.25);
    break;
  default:
    throw new Error("Unexpected fixture role " + role);
}
`;

export const installV23Fixture = async (workspace: string) => {
  const path = "fixture-agent.mjs";
  await put(workspace, path, fixtureSource);
  return (role: "planner" | "builder" | "reviewer" | "strengthen") => ({
    command: [process.execPath, join(workspace, path), role],
    timeout_ms: 5_000,
  });
};
