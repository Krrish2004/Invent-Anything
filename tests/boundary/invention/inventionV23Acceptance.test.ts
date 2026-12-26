import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

import { inventionLedgerSchema } from "../../../src/domain/invention/inventionLedger.js";
import {
  inventionConfigureResultSchema,
  inventionResultSchema,
} from "../../../src/domain/invention/inventionResults.js";
import { inventionRunRowSchema } from "../../../src/domain/invention/inventionRunJournal.js";
import { inventionSurveyRowSchema } from "../../../src/domain/invention/inventionSurveyJournal.js";
import { put } from "../../fixtures/inventionV18Cli.js";
import {
  blockerSummary,
  installV23Fixture,
  judgeApproach,
  pairDecision,
  pairKnowledge,
  pairPath,
  pairSource,
  readWorkspace,
  runV23Cli,
  strongTest,
  testCommand,
  testPath,
  weakTest,
} from "../../fixtures/inventionV23Acceptance.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const start = async () => {
  const workspace = await createTestTempDirectory("rea-v23-acceptance-");
  const step = async (command: string, input?: object) =>
    inventionResultSchema.parse(await runV23Cli(workspace, command, input));
  const configure = async (input: object) =>
    inventionConfigureResultSchema.parse(
      await runV23Cli(workspace, "configure-invention", {
        test_runner: { command: [process.execPath, "--test"] },
        apply: true,
        ...input,
      }),
    );
  const read = (path: string) => readWorkspace(workspace, path);
  const node = async () =>
    inventionLedgerSchema.parse(JSON.parse(await read(".ia/invention.json")))
      .nodes["1"];
  const lines = async (path: string) =>
    (await read(path))
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
  const runs = async () =>
    inventionRunRowSchema.array().parse(await lines(".ia/runs.jsonl"));
  await step("start-invention", {
    name: "Pair",
    goal: "Return the pair [1, 2].",
  });
  const agent = await installV23Fixture(workspace);
  return { workspace, step, configure, agent, read, node, lines, runs };
};

it("plans with a judge, retries an upheld review blocker, and journals the full spend", async () => {
  const { workspace, step, configure, agent, read, node, runs } = await start();
  await configure({
    planner: { ...agent("planner"), panel: { size: 3, depth: 0 } },
    builder: { ...agent("builder"), attempts: 2 },
    reviewer: {
      ...agent("reviewer"),
      lenses: ["contract"],
      completeness: false,
    },
  });

  const plan = await step("plan-invention", { apply: true, max_nodes: 1 });
  expect(plan.planned).toMatchObject([
    {
      node_id: "1",
      attempts: 1,
      decided: "buildable",
      panel: { candidates: 3, valid: 2, chosen: "judge" },
      spend: { usd: 0.5, runs: 4, input_tokens: 32, output_tokens: 16 },
    },
  ]);
  expect((await node())?.decision).toMatchObject({ approach: judgeApproach });
  const briefs = await readdir(join(workspace, ".ia", "briefs"));
  expect(briefs).toEqual(
    expect.arrayContaining([
      "panel-1-1.md",
      "panel-1-2.md",
      "panel-1-3.md",
      "judge-1.md",
    ]),
  );
  expect(briefs.filter((name) => /\.(answer|cost)\.json$/u.test(name))).toEqual(
    [],
  );

  const dispatch = await step("dispatch-invention", { apply: true });
  expect(dispatch.phase).toBe("complete");
  expect(dispatch.dispatched).toMatchObject([
    { node_id: "1", attempts: 2, passed: true, spend: { usd: 0.5, runs: 2 } },
  ]);
  expect(dispatch.dispatched?.[0]?.review).toEqual({
    rounds: 2,
    blocked: 1,
    lenses: ["contract"],
    findings: [],
    spend: { usd: 0.1875, runs: 3, input_tokens: 24, output_tokens: 12 },
  });
  expect((await node())?.build).toMatchObject({
    passed: true,
    test_command: testCommand,
  });
  expect(await read(pairPath)).toBe(pairSource);
  expect(await read(".ia/briefs/1.md")).toContain(blockerSummary);
  expect(await read(".ia/briefs/refute-1.md")).toContain(blockerSummary);
  expect(await read(".ia/briefs/review-1.md")).toContain(
    "rounds that sent the build back: 1",
  );
  expect(await runs()).toMatchObject([
    {
      kind: "planner",
      operation: "plan_invention",
      node_id: "1",
      ok: true,
      usd: 0.5,
    },
    {
      kind: "builder",
      operation: "dispatch_invention",
      node_id: "1",
      ok: true,
      attempts: 2,
      usd: 0.6875,
    },
  ]);
  expect(JSON.parse(await read(".ia/costs.json"))).toMatchObject({
    planner: { usd: 0.5, runs: 4 },
    builder: { usd: 0.5, runs: 2 },
  });
}, 90_000);

it("hardens a passing leaf, restores its source bytes, and surveys the new build", async () => {
  const { workspace, step, configure, agent, read, node, lines, runs } =
    await start();
  await configure({ builder: { ...agent("strengthen"), attempts: 1 } });
  await step("record-invention-knowledge", { node_id: "1", ...pairKnowledge });
  await step("decide-invention-node", {
    node_id: "1",
    decision: pairDecision,
  });
  await put(workspace, pairPath, pairSource);
  await put(workspace, testPath, weakTest);
  const submitted = await step("submit-invention-build", {
    node_id: "1",
    files: [pairPath],
    test_files: [testPath],
    test_command: testCommand,
    timeout_ms: 5_000,
  });
  expect(submitted.phase).toBe("complete");
  const original = (await node())?.build;
  expect(original?.passed).toBe(true);

  const hardened = await step("harden-invention", {
    node_ids: ["1"],
    max_rounds: 3,
    max_mutants: 2,
    min_score: 1,
    max_usd: 1,
  });
  const strongRound = {
    surveyed: ["1"],
    weak: [],
    strengthened: [],
    still_weak: [],
  };
  expect(hardened.harden).toEqual({
    stopped: "dry",
    rounds: [
      {
        round: 1,
        surveyed: ["1"],
        weak: ["1"],
        strengthened: ["1"],
        still_weak: [],
      },
      { round: 2, ...strongRound },
      { round: 3, ...strongRound },
    ],
    leaves: [
      {
        node_id: "1",
        attempts: 1,
        strengthened: true,
        restored: [pairPath],
        spend: { usd: 0.25, runs: 1, input_tokens: 8, output_tokens: 4 },
      },
    ],
    survivors: [],
  });
  expect(await read(pairPath)).toBe(pairSource);
  expect(await read(testPath)).toBe(strongTest);
  const hardenedBuild = (await node())?.build;
  expect(hardenedBuild?.build_id).toBeGreaterThan(original?.build_id ?? 0);
  expect(hardenedBuild?.files).toEqual(original?.files);
  expect(hardenedBuild?.test_files[0]?.sha256).not.toBe(
    original?.test_files[0]?.sha256,
  );
  const surveys = inventionSurveyRowSchema
    .array()
    .parse(await lines(".ia/survey.jsonl"));
  expect(surveys).toMatchObject([
    {
      node_id: "1",
      build_id: original?.build_id,
      mutants: 2,
      killed: 1,
      weak: true,
    },
    {
      node_id: "1",
      build_id: hardenedBuild?.build_id,
      mutants: 2,
      killed: 2,
      weak: false,
    },
  ]);
  expect(await runs()).toContainEqual(
    expect.objectContaining({
      operation: "harden_invention",
      kind: "builder",
      node_id: "1",
      ok: true,
      usd: 0.25,
    }),
  );
}, 90_000);
