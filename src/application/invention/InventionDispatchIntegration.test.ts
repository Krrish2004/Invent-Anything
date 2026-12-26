import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { reviewerConfigSchema } from "../../domain/invention/inventionReviewConfig.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { InventionMaintenanceService } from "./InventionMaintenanceService.js";
import {
  agentOwner,
  INVENTION_STOPPED,
} from "../../domain/invention/inventionRunOwners.js";
import { err, ok } from "../../domain/result.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
import {
  builderCalls,
  builderConfig,
  passRun,
  request,
  scope,
  setup,
} from "./InventionDispatchWorkflow.fixture.js";

const spend = { usd: 0.25, runs: 1, input_tokens: 12, output_tokens: 4 };
const blocker = {
  severity: "blocker",
  summary: "The empty input violates the contract.",
  evidence: "The contract accepts empty input and a.ts throws on it.",
  file: "a.ts",
  line: 1,
};

const reviewSetup = async (configured = true) => {
  const env = await setup({
    config: {
      ...builderConfig(),
      ...(configured && {
        reviewer: reviewerConfigSchema.parse({
          command: ["reviewer"],
          lenses: ["contract"],
        }),
      }),
    },
  });
  const records = new Map<string, string>();
  const writeAgentBrief = vi.fn(
    async (_ws: string, id: string, text: string) => {
      records.set(id, text);
      return ok(`/briefs/${id}.md`);
    },
  );
  const answer = (findings: readonly unknown[]) =>
    ok({ ...passRun, output_tail: JSON.stringify({ findings }) });
  const original = env.runTest.getMockImplementation();
  if (original === undefined) throw new Error("Missing test runner.");
  const owed = new Set<string>();
  env.runTest.mockImplementation(async (ws, command) => {
    if (command[0] !== "reviewer") return original(ws, command);
    const name = command.at(-1)?.slice("/briefs/".length, -".md".length) ?? "";
    owed.add(name);
    const ledger = await env.context.store.read(ws, "dispatch_invention");
    expect(ledger.ok && ledger.value?.nodes["1.1"]?.build).toBeNull();
    return name === "refute-1.1"
      ? answer([{ ...blocker, claim: 1 }])
      : answer([blocker]);
  });
  const context = {
    ...env.context,
    store: {
      ...env.context.store,
      writeAgentBrief,
      takeAgentCost: async (_ws: string, name: string) =>
        ok(owed.delete(name) ? spend : null),
    },
  };
  return { ...env, context, records, writeAgentBrief };
};

describe("dispatch leaf reviews", () => {
  it("charges review-only work once through public dispatch and refuses the next paid call", async () => {
    const env = await reviewSetup();
    const rows: InventionRunRow[] = [];
    const service = new InventionMaintenanceService({
      ...env.context,
      store: {
        ...env.context.store,
        readBudget: async () => ok({ ceiling_usd: 2, per_day_usd: 1 }),
        readRunRows: async () => ok({ rows }),
        appendRunRows: async (_ws, batch) => {
          rows.push(...batch);
          return ok(null);
        },
      },
    });
    const input = { workspace: scope.workspace, apply: true };
    const first = await service.dispatch(input);
    if (!first.ok) throw first.error;
    expect(first.value.spend?.usd).toBe(1);
    expect(first.value.dispatched).toHaveLength(1);
    expect(rows).toMatchObject([{ node_id: "1.1", kind: "builder", usd: 1 }]);
    expect((await service.dispatch(input)).ok).toBe(false);
    expect((await service.dispatch({ ...input, apply: false })).ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(builderCalls(env.runTest)).toHaveLength(2);
  });

  it("retries an upheld blocker, records the final attempt and charges reviewer spend to the budget", async () => {
    const env = await reviewSetup();
    const result = await dispatchInWorkspace(
      env.context,
      request(),
      undefined,
      {
        budgetUsd: 1,
      },
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      {
        node_id: "1.1",
        attempts: 2,
        passed: true,
        review: {
          rounds: 2,
          blocked: 1,
          lenses: ["contract"],
          findings: [{ ...blocker, lens: "contract" }],
          spend: { usd: 1, runs: 4, input_tokens: 48, output_tokens: 16 },
        },
      },
    ]);
    expect(env.briefs.get("1.1")?.[1]).toContain(blocker.summary);
    expect(env.records.get("review-1.1-contract")).toContain(blocker.summary);
    expect(env.records.get("review-1.1")).toContain(blocker.summary);
    expect(
      result.value.limitations?.some((line) => line.includes(blocker.summary)),
    ).toBe(true);
    expect(result.value.spend?.usd).toBe(1);
    expect(builderCalls(env.runTest)).toHaveLength(2);
    expect(env.claims()).toEqual([]);
  });

  it("leaves dispatch rows and execution unchanged without a reviewer block", async () => {
    const env = await reviewSetup(false);
    const result = await dispatchInWorkspace(
      env.context,
      request({ limit: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      { node_id: "1.1", attempts: 1, passed: true },
    ]);
    expect(env.writeAgentBrief).not.toHaveBeenCalled();
  });

  it("does not review a build that fails its tests", async () => {
    const env = await reviewSetup();
    const original = env.runTest.getMockImplementation();
    if (original === undefined) throw new Error("Missing test runner.");
    env.runTest.mockImplementation(async (ws, command) =>
      command[0] === "vitest"
        ? ok({ ...passRun, exit_code: 1 })
        : original(ws, command),
    );
    const result = await dispatchInWorkspace(
      env.context,
      request({ limit: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]).toMatchObject({
      attempts: 2,
      passed: false,
    });
    expect(env.writeAgentBrief).not.toHaveBeenCalled();
  });
});

describe("dispatch run faults", () => {
  const retry = "2100-01-01T00:00:00.000Z";

  it.each([0, 1])(
    "uses a fault file only for a failed builder (exit %i)",
    async (exit_code) => {
      const env = await setup({
        files: ["a.ts"],
        cost: spend,
        builder: async (_id, _call, files) => {
          files.add("scratch.txt");
          return { ...passRun, exit_code };
        },
      });
      const takeRunFault = vi.fn(async () =>
        ok(
          builderCalls(env.runTest).length > 0
            ? { class: "provider_limit" as const, retry_at: retry }
            : null,
        ),
      );
      const context = {
        ...env.context,
        store: { ...env.context.store, takeRunFault },
      };
      const result = await dispatchInWorkspace(
        context,
        request({ limit: exit_code === 0 ? 1 : 50 }),
      );
      if (!result.ok) throw result.error;
      expect(builderCalls(env.runTest)).toHaveLength(1);
      expect(takeRunFault).toHaveBeenCalledTimes(2);
      expect(env.claims()).toEqual([]);
      expect(result.value.dispatched).toHaveLength(1);
      const row = result.value.dispatched?.[0];
      if (exit_code === 0) {
        expect(row).toMatchObject({ passed: true, attempts: 1 });
        expect(row).not.toHaveProperty("stalled");
        return;
      }
      expect(row).toMatchObject({
        attempts: 0,
        passed: false,
        spend,
        stalled: { class: "provider_limit", retry_at: retry },
      });
      expect(row).not.toHaveProperty("not_started");
      expect(row).not.toHaveProperty("removed");
      expect(env.workspaceFiles.has("scratch.txt")).toBe(true);
      expect(env.briefs.get("1.1")).toHaveLength(1);
      expect(result.value.next.guidance).toContain(
        `Repeat this call after ${retry}.`,
      );
      expect(result.value.limitations).toContain(result.value.next.guidance);
    },
  );

  it("preserves work when the test runner refuses under the memory floor", async () => {
    const env = await setup();
    const memory = new AnalysisInputError(
      "submit_invention_build",
      { userMessage: "Only 1 MiB of memory is free." },
      [
        {
          path: ["workspace"],
          reason: "invalid_value",
          observed: { fault: "memory_short" },
        },
      ],
    );
    const original = env.runTest.getMockImplementation();
    if (original === undefined) throw new Error("Missing test runner.");
    const runTest = vi.fn(async (ws: string, command: readonly string[]) =>
      command[0] === "builder" ? original(ws, command) : err(memory),
    );
    const probe = { ...env.context.probe, runTest };
    const result = await dispatchInWorkspace(
      { ...env.context, probe },
      request(),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      {
        node_id: "1.1",
        attempts: 1,
        passed: false,
        reason: memory.userMessage,
        stalled: { class: "host_short" },
      },
    ]);
    expect(builderCalls(runTest)).toHaveLength(1);
  });
});

describe("dispatch batch admission", () => {
  it("passes the configured test timeout through to build verification", async () => {
    const env = await setup({
      config: { ...builderConfig(), test_limits: { test_timeout_ms: 12_000 } },
    });
    const runTest = vi.fn(env.context.probe.runTest);
    const context = {
      ...env.context,
      probe: { ...env.context.probe, runTest },
    };
    const result = await dispatchInWorkspace(context, request({ limit: 1 }));
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]?.passed).toBe(true);
    const test = runTest.mock.calls.find((call) => call[1][0] === "vitest");
    expect(test?.[2]).toBe(12_000);
  });

  it("honors a lowered width and ends the next batch under the floor", async () => {
    const env = await setup({ config: builderConfig({ concurrency: 2 }) });
    const resourceGate = vi
      .fn()
      .mockResolvedValueOnce(
        ok({ concurrency: 1, limitation: "Memory allows one builder." }),
      )
      .mockResolvedValue(
        err(
          new AnalysisInputError("dispatch_invention", {
            userMessage: "Memory fell under the floor.",
          }),
        ),
      );
    const probe = { ...env.context.probe, resourceGate };
    const result = await dispatchInWorkspace(
      { ...env.context, probe },
      request(),
    );
    if (!result.ok) throw result.error;
    expect(resourceGate.mock.calls).toEqual([
      [2, "builders"],
      [1, "builders"],
    ]);
    expect(builderCalls(env.runTest)).toHaveLength(1);
    expect(result.value.limitations).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Memory allows one builder."),
        expect.stringContaining("Memory fell under the floor."),
      ]),
    );
  });

  it("claims with the process owner and honors a stop file between batches", async () => {
    const env = await setup();
    const owner = { pid: 17, started: "123" };
    const keepClaims = env.context.store.writeClaims;
    if (keepClaims === undefined) throw new Error("Missing claims store.");
    const writeClaims = vi.fn(keepClaims);
    const context = {
      ...env.context,
      store: { ...env.context.store, writeClaims },
      probe: {
        ...env.context.probe,
        processOwner: async () => owner,
        stopRequested: async () => builderCalls(env.runTest).length > 0,
      },
    };
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(agentOwner(writeClaims.mock.calls[0]?.[1][0]?.agent ?? "")).toEqual(
      owner,
    );
    expect(builderCalls(env.runTest)).toHaveLength(1);
    expect(result.value.limitations).toContain(INVENTION_STOPPED);
  });
});
