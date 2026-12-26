import { describe, expect, it, vi } from "vitest";
import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type {
  InventionResult,
  InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { planInWorkspace } from "./InventionPlanWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "derived", reference: "r" }],
};
const split = {
  kind: "split",
  glue: "join",
  children: [
    { title: "Left", goal: "l" },
    { title: "Right", goal: "r" },
  ],
};
const unit = (file: string) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 20,
  depends_on: [],
  files: [file],
});
const answer = (decision: unknown) => JSON.stringify({ knowledge, decision });
const good = (title: string): string =>
  answer(title === "T" ? split : unit(title === "Left" ? "a.ts" : "b.ts"));

const titleOf = (brief: string): string =>
  /^# Plan node [\d.]+: (.+)$/mu.exec(brief)![1]!;
const outcome = (text: string, exit_code = 0): InventionTestRun => ({
  exit_code,
  duration_ms: 1,
  timed_out: false,
  output_tail: text,
});

/** The model flag of a recorded planner command, if any. */
const modelOf = (command: readonly string[]): string | undefined =>
  command[command.indexOf("--model") + 1];

type Reply = (title: string, model: string | undefined) => InventionTestRun;

const setup = async (
  planner: Record<string, unknown>,
  reply: Reply,
  costed = false,
  history?: InventionCostHistory,
) => {
  const ledgers = new Map<string, InventionLedger>();
  const briefs = new Map<string, string>();
  const config = {
    planner: { timeout_ms: 1000, attempts: 2, ...planner },
  } as unknown as InventionWorkspaceConfig;
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(config),
    writeBrief: async (_ws: string, id: string, text: string) => {
      briefs.set(id, text);
      return ok(`/briefs/${id}.md`);
    },
    takeRunCost: async () =>
      ok(
        costed
          ? { usd: 0.1, runs: 1, input_tokens: 1, output_tokens: 1 }
          : null,
      ),
    takePlanAnswer: async () => ok(null),
    ...(history !== undefined && {
      readCostHistory: async () => ok({ history }),
    }),
  } as unknown as InventionLedgerStore;
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) => {
    const id = /plan-([\d.]+)\.md$/u.exec(command.at(-1)!)![1]!;
    const model = modelOf(command);
    return ok(reply(titleOf(briefs.get(`plan-${id}`)!), model));
  });
  const plannerPreset = vi.fn(
    (_preset: string, model: string, cap?: number) => [
      "plan",
      "--model",
      model,
      ...(cap === undefined ? [] : ["--cap", String(cap)]),
    ],
  );
  const probe = { runTest, plannerPreset } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  return { context, runTest, plannerPreset };
};

const planAll = async (context: InventionServiceContext) =>
  (
    (await planInWorkspace(context, {
      workspace: WS,
      apply: true,
      max_nodes: 50,
    } as never)) as { value: InventionResult }
  ).value.planned!;

const base = (node_id: string, decided: string, model: string) => ({
  node_id,
  attempts: 1,
  decided,
  model,
  spend_by_model: {
    [model]: { usd: 0, runs: 1, input_tokens: 0, output_tokens: 0 },
  },
});

const easy: Reply = (title) => outcome(good(title));
const preset = { preset: "claude", model: "sonnet" };

describe("planner routing", () => {
  it("plans a deep node with the small model and a shallow one with the normal model", async () => {
    const { context, runTest } = await setup(
      { ...preset, small_model: "haiku", small_depth: 2 },
      easy,
    );
    const entries = await planAll(context);
    expect(entries).toEqual([
      { ...base("1", "split", "sonnet"), attempts: 1 },
      { ...base("1.1", "buildable", "haiku"), attempts: 1 },
      { ...base("1.2", "buildable", "haiku"), attempts: 1 },
    ]);
    expect(runTest).toHaveBeenCalledTimes(3);
  });

  it("uses the normal model everywhere when small_depth is not reached", async () => {
    const { context } = await setup({ ...preset, small_model: "haiku" }, easy);
    const entries = await planAll(context);
    expect(entries.map((entry) => entry.model)).toEqual([
      "sonnet",
      "sonnet",
      "sonnet",
    ]);
  });

  it("retries a deep node refused by the small model once with the normal model", async () => {
    const weak: Reply = (title, model) =>
      model === "haiku" ? outcome("nonsense") : outcome(good(title));
    const { context, runTest } = await setup(
      { ...preset, small_model: "haiku", small_depth: 2 },
      weak,
    );
    const entries = await planAll(context);
    const left = entries.find((entry) => entry.node_id === "1.1");
    expect(left).toEqual({
      node_id: "1.1",
      attempts: 3,
      decided: "buildable",
      model: "sonnet",
      spend_by_model: {
        haiku: { usd: 0, runs: 2, input_tokens: 0, output_tokens: 0 },
        sonnet: { usd: 0, runs: 1, input_tokens: 0, output_tokens: 0 },
      },
    });
    const models = runTest.mock.calls.map(([, command]) => modelOf(command));
    expect(models.filter((model) => model === "haiku")).toHaveLength(4);
  });

  it("records the last model when every attempt is refused", async () => {
    const never: Reply = (title) =>
      title === "T" ? outcome(good(title)) : outcome("nonsense");
    const { context } = await setup(
      { ...preset, small_model: "haiku", small_depth: 2 },
      never,
    );
    const entries = await planAll(context);
    expect(entries.find((entry) => entry.node_id === "1.1")).toMatchObject({
      attempts: 3,
      decided: null,
      model: "sonnet",
    });
  });

  it("does not route an explicit command and records no model", async () => {
    const { context, plannerPreset } = await setup(
      {
        command: ["planner", "--brief"],
        small_model: "haiku",
        small_depth: 2,
      },
      easy,
    );
    const entries = await planAll(context);
    expect(entries.every((entry) => !("model" in entry))).toBe(true);
    expect(plannerPreset).not.toHaveBeenCalled();
  });
});

describe("planner run cap", () => {
  it("passes max_run_usd to the preset for both models", async () => {
    const { context, plannerPreset } = await setup(
      { ...preset, small_model: "haiku", small_depth: 2, max_run_usd: 0.5 },
      easy,
    );
    await planAll(context);
    expect(plannerPreset).toHaveBeenCalledWith("claude", "sonnet", 0.5);
    expect(plannerPreset).toHaveBeenCalledWith("claude", "haiku", 0.5);
  });

  it("counts a run that hits its cap (exit 1) as a refusal", async () => {
    const capped: Reply = () => outcome("Reached maximum budget", 1);
    const { context } = await setup(
      { ...preset, max_run_usd: 0.1 },
      capped,
      true,
    );
    const entries = await planAll(context);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      node_id: "1",
      attempts: 2,
      decided: null,
    });
    expect(entries[0]!.reason).toContain("exited with 1");
  });
});

const record = (runs: number, decided: number): InventionCostHistory => ({
  planner: { usd: 0, runs },
  builder: { usd: 0, runs: 0 },
  planner_by_model: { haiku: { usd: 1, runs, decided } },
});

const planResult = async (context: InventionServiceContext) =>
  (
    (await planInWorkspace(context, {
      workspace: WS,
      apply: true,
      max_nodes: 50,
    } as never)) as { value: InventionResult }
  ).value;

describe("planner depth by record", () => {
  const routed = { ...preset, small_model: "haiku", small_depth: 3 };

  it("plans one level shallower once the small model decided 90% of 5 runs", async () => {
    const { context } = await setup(routed, easy, false, record(10, 9));
    const value = await planResult(context);
    expect(value.small_depth_used?.depth).toBe(2);
    expect(value.planned?.map((entry) => entry.model)).toEqual([
      "sonnet",
      "haiku",
      "haiku",
    ]);
  });

  it("plans one level deeper below 60%", async () => {
    const { context } = await setup(routed, easy, false, record(10, 5));
    const value = await planResult(context);
    expect(value.small_depth_used?.depth).toBe(4);
    expect(value.planned?.every((entry) => entry.model === "sonnet")).toBe(
      true,
    );
  });

  it("uses the configured depth without history and says so", async () => {
    const { context } = await setup(routed, easy);
    const value = await planResult(context);
    expect(value.small_depth_used?.depth).toBe(3);
    expect(value.small_depth_used?.reason).toContain("as configured");
  });

  it("reports no depth without a small model", async () => {
    const { context } = await setup(preset, easy);
    expect((await planResult(context)).small_depth_used).toBeUndefined();
  });
});
