import { describe, expect, it, vi } from "vitest";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";

import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const run = (over: Partial<InventionTestRun> = {}): InventionTestRun => ({
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
  ...over,
});
const config = (builder: Record<string, unknown>) =>
  ({
    test_runner: { command: ["vitest", "run"] },
    builder: { concurrency: 1, timeout_ms: 1000, attempts: 2, ...builder },
  }) as InventionWorkspaceConfig;
const request = (over: Record<string, unknown> = {}) =>
  ({ workspace: WS, apply: true, limit: 50, ...over }) as never;

const setup = async (
  builder: Record<string, unknown>,
  options: {
    builderPreset?: InventionBuildProbe["builderPreset"];
    outputs?: string[];
    loc?: number;
    /** Reports by take: the first is the stale one IA discards before the attempts. */
    costs?: number[];
  } = {},
) => {
  const ledgers = new Map<string, InventionLedger>();
  let claims: InventionClaim[] = [];
  const logs: { nodeId: string; attempt: number; text: string }[] = [];
  const events: InventionProgressEvent[] = [];
  const outputs = [...(options.outputs ?? [])];
  const costs = [...(options.costs ?? [])];
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(config(builder)),
    ...(options.costs !== undefined && {
      takeRunCost: async () => {
        const usd = costs.shift();
        return ok(
          usd === undefined
            ? null
            : { usd, runs: 1, input_tokens: 1, output_tokens: 2 },
        );
      },
    }),
    readClaims: async () => ok(claims),
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      claims = [...next];
      return ok(null);
    },
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    writeBuildLog: async (
      _ws: string,
      log: { nodeId: string; attempt: number; text: string },
    ) => {
      logs.push(log);
      return ok(`/builds/${log.nodeId}/attempt-${log.attempt}.log`);
    },
  } as unknown as InventionLedgerStore;
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) =>
    command[0] === "claude-builder"
      ? ok(run(outputs.length > 0 ? JSON.parse(outputs.shift()!) : {}))
      : ok(run()),
  );
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    runTest,
    redCheck: async () => ok(run({ exit_code: 1 })),
    listTests: async () => ok(["a.test.ts"]),
    imports: async () => ok(new Map<string, readonly string[]>()),
    ...(options.builderPreset && { builderPreset: options.builderPreset }),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  const know = {
    kind: "record_knowledge" as const,
    node_id: "1",
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  };
  await changeInWorkspace(context, scope, know);
  await changeInWorkspace(context, scope, {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "buildable",
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: options.loc ?? 5,
      depends_on: [],
      files: ["a.ts"],
    },
  });
  return { context, runTest, logs, events };
};

const fail = JSON.stringify({ exit_code: 1 });
const preset = (log: string[]) =>
  vi.fn((_preset: string, model: string) => {
    log.push(model);
    return ["claude-builder", model];
  });
const routed = { preset: "claude", model: "opus", small_model: "haiku" };

describe("dispatch model routing", () => {
  it("runs a small leaf's first attempt on small_model and the retry on the normal model", async () => {
    const used: string[] = [];
    const { context, runTest } = await setup(routed, {
      builderPreset: preset(used),
      outputs: [fail],
    });
    const out = await dispatchInWorkspace(context, request());
    const commands = runTest.mock.calls
      .map((call) => call[1] as string[])
      .filter((c) => c[0] === "claude-builder")
      .map((c) => c[1]);
    expect(commands).toEqual(["haiku", "opus"]);
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual([
      "haiku",
      "opus",
    ]);
  });

  it("never uses small_model for a leaf above small_loc", async () => {
    const { context, runTest } = await setup(
      { ...routed, small_loc: 4 },
      { builderPreset: preset([]), loc: 5 },
    );
    const out = await dispatchInWorkspace(context, request());
    const builds = runTest.mock.calls
      .map((call) => call[1] as string[])
      .filter((c) => c[0] === "claude-builder");
    expect(builds.map((c) => c[1])).toEqual(["opus"]);
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual(["opus"]);
  });

  it("uses small_model at exactly small_loc, default 40", async () => {
    const { context } = await setup(routed, {
      builderPreset: preset([]),
      loc: 40,
    });
    const out = await dispatchInWorkspace(context, request());
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual(["haiku"]);
  });

  it("is unchanged without small_model", async () => {
    const { context } = await setup(
      { preset: "claude", model: "opus" },
      { builderPreset: preset([]), outputs: [fail] },
    );
    const out = await dispatchInWorkspace(context, request());
    expect(out.ok && out.value.dispatched?.[0]?.models).toEqual([
      "opus",
      "opus",
    ]);
  });

  it("does not route an explicit command builder", async () => {
    const used: string[] = [];
    const { context } = await setup(
      { command: ["my-builder"], small_model: "haiku" },
      { builderPreset: preset(used) },
    );
    const out = await dispatchInWorkspace(context, request());
    expect(used).toEqual([]);
    expect(out.ok && out.value.dispatched?.[0]).not.toHaveProperty("models");
  });

  it("records each attempt's spend under its model", async () => {
    const { context } = await setup(routed, {
      builderPreset: preset([]),
      outputs: [fail],
      costs: [9, 0.01, 0.05],
    });
    const out = await dispatchInWorkspace(context, request());
    const entry = out.ok ? out.value.dispatched?.[0] : undefined;
    expect(entry?.spend_by_model).toEqual({
      haiku: { usd: 0.01, runs: 1, input_tokens: 1, output_tokens: 2 },
      opus: { usd: 0.05, runs: 1, input_tokens: 1, output_tokens: 2 },
    });
    expect(entry?.spend?.usd).toBeCloseTo(0.06, 9);
  });

  it("adds attempts on the same model and leaves spend_by_model off for a command builder", async () => {
    const same = await setup(
      { preset: "claude", model: "opus" },
      { builderPreset: preset([]), outputs: [fail], costs: [9, 0.02, 0.03] },
    );
    const out = await dispatchInWorkspace(same.context, request());
    const byModel = out.ok ? out.value.dispatched?.[0]?.spend_by_model : null;
    expect(Object.keys(byModel ?? {})).toEqual(["opus"]);
    expect(byModel?.opus?.usd).toBeCloseTo(0.05, 9);
    expect(byModel?.opus?.runs).toBe(2);
    const command = await setup(
      { command: ["my-builder"] },
      { builderPreset: preset([]), costs: [9, 0.02] },
    );
    const plain = await dispatchInWorkspace(command.context, request());
    const entry = plain.ok ? plain.value.dispatched?.[0] : undefined;
    expect(entry?.spend?.usd).toBe(0.02);
    expect(entry).not.toHaveProperty("spend_by_model");
  });
});
