import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { planInWorkspace } from "./InventionPlanWorkflow.js";
import { cut } from "./InventionRunStart.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const unit = {
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
  files: ["a.ts"],
};
const good = JSON.stringify({ knowledge, decision: unit });
const run = (over: Partial<InventionTestRun> = {}): InventionTestRun => ({
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
  ...over,
});
const spend = { usd: 0.1, runs: 1, input_tokens: 1, output_tokens: 1 };
const missing = () =>
  err(new AnalysisInputError("test", { userMessage: "spawn ENOENT" }));

type Reply = () => ReturnType<InventionBuildProbe["runTest"]>;

const base = (config: unknown, reply: { current: Reply }, costed: boolean) => {
  const ledgers = new Map<string, InventionLedger>();
  let claims: InventionClaim[] = [];
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(config as InventionWorkspaceConfig),
    readClaims: async () => ok(claims),
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      claims = [...next];
      return ok(null);
    },
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    writeBuildLog: async () => ok("/log"),
    takePlanAnswer: async () => ok(null),
    takeRunCost: async () => ok(costed ? spend : null),
  } as unknown as InventionLedgerStore;
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) =>
    command[0] === "tool" || command[0] === "preset"
      ? reply.current()
      : ok(run()),
  );
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    runTest,
    redCheck: async () => ok(run({ exit_code: 1 })),
    listTests: async () => ok(["a.test.ts"]),
    imports: async () => ok(new Map<string, readonly string[]>()),
    plannerPreset: () => ["preset"],
    builderPreset: () => ["preset"],
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, runTest, ledgers };
};

const planner = (over: Record<string, unknown>) => ({
  planner: { timeout_ms: 1000, attempts: 3, ...over },
});
const planRequest = { workspace: WS, apply: true, max_nodes: 50 } as never;

const planSetup = async (
  over: Record<string, unknown>,
  first: Reply,
  costed = false,
) => {
  const reply = { current: first };
  const env = base(planner(over), reply, costed);
  await startInWorkspace(env.context, { workspace: WS, name: "T", goal: "g" });
  return { ...env, reply };
};

describe("planner that could not start", () => {
  it("makes one try, stops the run and leaves the node open, then a rerun decides it", async () => {
    const env = await planSetup({ command: ["tool"] }, async () => missing());
    const result = await planInWorkspace(env.context, planRequest);
    if (!result.ok) throw result.error;
    expect(env.runTest).toHaveBeenCalledTimes(1);
    expect(result.value.planned).toEqual([
      expect.objectContaining({
        node_id: "1",
        attempts: 0,
        decided: null,
        not_started: true,
        reason: expect.stringContaining("The planner could not start"),
      }),
    ]);
    expect(result.value.limitations).toEqual([
      expect.stringMatching(
        /^Node 1: the planner could not start \((?!.*could not start).*spawn ENOENT.*\), so IA stopped; fix it and rerun\.$/u,
      ),
    ]);
    expect(inventionStatuses(env.ledgers.get(WS)!).get("1")).toBe(
      "needs_knowledge",
    );
    env.reply.current = async () => ok(run({ output_tail: good }));
    const again = await planInWorkspace(env.context, planRequest);
    expect(again.ok && again.value.planned?.[0]).toMatchObject({
      decided: "buildable",
    });
  });

  it("treats a preset exiting 1 with no cost as not started", async () => {
    const env = await planSetup(
      { preset: "claude", model: "sonnet" },
      async () => ok(run({ exit_code: 1, output_tail: "claude: not found" })),
    );
    const result = await planInWorkspace(env.context, planRequest);
    expect(env.runTest).toHaveBeenCalledTimes(1);
    expect(result.ok && result.value.planned?.[0]).toMatchObject({
      attempts: 0,
      not_started: true,
    });
  });

  it("treats a preset exiting 1 with a cost as an ordinary refusal that retries", async () => {
    const env = await planSetup(
      { preset: "claude", model: "sonnet" },
      async () => ok(run({ exit_code: 1, output_tail: "budget" })),
      true,
    );
    const result = await planInWorkspace(env.context, planRequest);
    expect(env.runTest).toHaveBeenCalledTimes(3);
    const entry = result.ok ? result.value.planned?.[0] : undefined;
    expect(entry).toMatchObject({ attempts: 3, decided: null });
    expect(entry).not.toHaveProperty("not_started");
  });

  it("does not count an explicit command's non-zero exit as not started", async () => {
    const env = await planSetup({ command: ["tool"] }, async () =>
      ok(run({ exit_code: 1, output_tail: "no idea" })),
    );
    await planInWorkspace(env.context, planRequest);
    expect(env.runTest).toHaveBeenCalledTimes(3);
  });

  it("keeps at most 400 characters of the output in a reason", async () => {
    const env = await planSetup({ command: ["tool"], attempts: 1 }, async () =>
      ok(run({ exit_code: 1, output_tail: "x".repeat(900) })),
    );
    const result = await planInWorkspace(env.context, planRequest);
    const reason = result.ok ? result.value.planned?.[0]?.reason : undefined;
    expect(reason).toContain("…");
    expect(reason!.length).toBeLessThan(450);
    expect(cut("y".repeat(401))).toHaveLength(400);
    expect(cut("short")).toBe("short");
  });
});

const buildSetup = async (
  builder: Record<string, unknown>,
  first: Reply,
  costed = false,
) => {
  const reply = { current: first };
  const env = base(
    {
      test_runner: { command: ["vitest", "run"] },
      builder: { concurrency: 1, timeout_ms: 1000, attempts: 3, ...builder },
    },
    reply,
    costed,
  );
  await startInWorkspace(env.context, { workspace: WS, name: "T", goal: "g" });
  await changeInWorkspace(env.context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge,
  });
  await changeInWorkspace(env.context, scope, {
    kind: "decide",
    node_id: "1",
    decision: unit as never,
  });
  return { ...env, reply };
};
const dispatchRequest = { workspace: WS, apply: true, limit: 50 } as never;

describe("builder that could not start", () => {
  it("makes one try, reports it and can be dispatched again", async () => {
    const env = await buildSetup({ command: ["tool"] }, async () => missing());
    const result = await dispatchInWorkspace(env.context, dispatchRequest);
    if (!result.ok) throw result.error;
    expect(env.runTest).toHaveBeenCalledTimes(1);
    expect(result.value.dispatched).toEqual([
      expect.objectContaining({
        node_id: "1",
        attempts: 0,
        passed: false,
        not_started: true,
        reason: expect.stringContaining("The builder could not start"),
      }),
    ]);
    expect(result.value.limitations).toEqual([
      expect.stringMatching(
        /^Node 1: the builder could not start \((?!.*could not start).*spawn ENOENT.*\), so IA stopped; fix it and rerun\.$/u,
      ),
    ]);
    env.reply.current = async () => ok(run());
    const again = await dispatchInWorkspace(env.context, dispatchRequest);
    expect(again.ok && again.value.dispatched?.[0]).toMatchObject({
      node_id: "1",
      passed: true,
    });
  });

  it("treats a preset exiting 1 with no cost as not started", async () => {
    const env = await buildSetup({ preset: "claude" }, async () =>
      ok(run({ exit_code: 1, output_tail: "claude: not found" })),
    );
    const result = await dispatchInWorkspace(env.context, dispatchRequest);
    expect(env.runTest).toHaveBeenCalledTimes(1);
    expect(result.ok && result.value.dispatched?.[0]).toMatchObject({
      not_started: true,
    });
  });

  it("treats a preset exiting 1 with a cost as an ordinary failure that retries", async () => {
    const env = await buildSetup(
      { preset: "claude" },
      async () => ok(run({ exit_code: 1, output_tail: "budget" })),
      true,
    );
    const result = await dispatchInWorkspace(env.context, dispatchRequest);
    expect(env.runTest).toHaveBeenCalledTimes(3);
    const entry = result.ok ? result.value.dispatched?.[0] : undefined;
    expect(entry).toMatchObject({ attempts: 3, passed: false });
    expect(entry).not.toHaveProperty("not_started");
  });

  it("keeps at most 400 characters of the output in a reason", async () => {
    const env = await buildSetup({ command: ["tool"], attempts: 1 }, async () =>
      ok(run({ exit_code: 1, output_tail: "x".repeat(900) })),
    );
    const result = await dispatchInWorkspace(env.context, dispatchRequest);
    const reason = result.ok ? result.value.dispatched?.[0]?.reason : undefined;
    expect(reason).toContain("…");
    expect(reason!.length).toBeLessThan(450);
  });
});
