import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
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
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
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
  } = {},
) => {
  const ledgers = new Map<string, InventionLedger>();
  let claims: InventionClaim[] = [];
  const logs: { nodeId: string; attempt: number; text: string }[] = [];
  const events: InventionProgressEvent[] = [];
  const outputs = [...(options.outputs ?? [])];
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(config(builder)),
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
      estimated_loc: 5,
      depends_on: [],
      files: ["a.ts"],
    },
  });
  return { context, runTest, logs, events };
};

describe("dispatch with a builder preset", () => {
  it("runs the command the probe expands from the preset and model", async () => {
    const builderPreset = vi.fn(() => ["claude-builder", "--model", "opus"]);
    const { context, runTest } = await setup(
      { preset: "claude", model: "opus" },
      { builderPreset },
    );
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(builderPreset).toHaveBeenCalledWith("claude", "opus");
    expect(runTest.mock.calls[0]?.[1]).toEqual([
      "claude-builder",
      "--model",
      "opus",
      "/briefs/1.md",
    ]);
    expect(result.value.dispatched?.[0]).toMatchObject({ passed: true });
  });

  it("defaults the model to sonnet and previews the expanded command", async () => {
    const builderPreset = vi.fn(() => ["claude-builder"]);
    const { context } = await setup({ preset: "claude" }, { builderPreset });
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    expect(builderPreset).toHaveBeenCalledWith("claude", "sonnet");
    expect(result.ok && result.value.dispatched?.[0]?.reason).toBe(
      "claude-builder <brief>",
    );
  });

  it("refuses a preset the probe cannot expand", async () => {
    const { context } = await setup({ preset: "claude" });
    const result = await dispatchInWorkspace(context, request());
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
  });
});

describe("dispatch builder logs and progress", () => {
  const builderPreset = () => ["claude-builder"];

  it("writes a log per attempt and returns the last one", async () => {
    const { context, logs } = await setup(
      { preset: "claude" },
      {
        builderPreset,
        outputs: [
          JSON.stringify({ exit_code: 2, output_tail: "first try" }),
          JSON.stringify({ output_tail: "second try" }),
        ],
      },
    );
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(logs).toEqual([
      { nodeId: "1", attempt: 1, text: "first try" },
      { nodeId: "1", attempt: 2, text: "second try" },
    ]);
    expect(result.value.dispatched).toEqual([
      {
        node_id: "1",
        attempts: 2,
        passed: true,
        log: "/builds/1/attempt-2.log",
        models: ["sonnet", "sonnet"],
      },
    ]);
  });

  it("emits attempt and passed events with counts", async () => {
    const { context, events } = await setup(
      { preset: "claude" },
      { builderPreset },
    );
    await dispatchInWorkspace(context, request());
    expect(
      events.map(({ operation, event, node_id, done, total }) => ({
        operation,
        event,
        node_id,
        done,
        total,
      })),
    ).toEqual([
      {
        operation: "dispatch_invention",
        event: "attempt",
        node_id: "1",
        done: 0,
        total: 1,
      },
      {
        operation: "dispatch_invention",
        event: "passed",
        node_id: "1",
        done: 0,
        total: 1,
      },
    ]);
  });

  it("emits failed when every attempt fails", async () => {
    const { context, events } = await setup(
      { preset: "claude", attempts: 1 },
      { builderPreset, outputs: [JSON.stringify({ exit_code: 1 })] },
    );
    await dispatchInWorkspace(context, request());
    expect(events.map((event) => event.event)).toEqual(["attempt", "failed"]);
  });
});

describe("dispatch with a run cap", () => {
  it("passes max_run_usd to the preset and counts a capped run as failed", async () => {
    const builderPreset = vi.fn(() => ["claude-builder"]);
    const { context } = await setup(
      { preset: "claude", max_run_usd: 1.5, attempts: 1 },
      { builderPreset, outputs: [JSON.stringify({ exit_code: 1 })] },
    );
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(builderPreset).toHaveBeenCalledWith("claude", "sonnet", 1.5);
    expect(result.value.dispatched?.[0]).toMatchObject({ passed: false });
  });
});
