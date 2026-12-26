import { describe, expect, it } from "vitest";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  stalledNote,
  type RunFault,
} from "../../domain/invention/inventionRunFault.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { Job, Seen } from "./InventionDispatchJob.js";
import {
  RETRY_GRACE_MS,
  runFaultOfRun,
  stalledFields,
  stalledOutcome,
  submissionFault,
  waitForRetry,
  type RunFaultContext,
} from "./InventionRunFaults.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const OP = "dispatch_invention";
const AT = { workspace: WS, briefId: "1.2", operation: OP };
const NOW = new Date("2026-11-27T10:00:00.000Z");
const HOUR_MS = 3_600_000;
const LIMIT: RunFault = {
  class: "provider_limit",
  retry_at: "2026-11-27T15:00:00.000Z",
  detail: "Claude AI usage limit reached|1795791600",
};
const SPEND: InventionSpend = {
  usd: 0.5,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
};
const JOB: Job = {
  workspace: WS,
  node_id: "1.2",
  agent: "ia-dispatch-1",
  builder: { preset: "claude", concurrency: 1, timeout_ms: 1000, attempts: 2 },
  command: ["builder"],
};

const ran = (exit_code: number | null, timed_out = false) =>
  ok({ exit_code, output_tail: "", timed_out, duration_ms: 1 }) as RunResult;

/** A refusal whose issue carries a mark, as the gates and `violationError` write theirs. */
const refusal = (observed: Record<string, string>, userMessage: string) =>
  new AnalysisInputError(OP, { userMessage, conformsToInputContract: true }, [
    { path: ["workspace"], reason: "invalid_value", observed },
  ]);

const notRun = (error: AnalysisInputError | AnalysisCancelledError) =>
  err(error) as RunResult;

/** A context over the given store; the probe and the queue are never used. */
const contextOf = (store: object): RunFaultContext => ({
  store: store as unknown as RunFaultContext["store"],
  probe: {} as unknown as RunFaultContext["probe"],
  queue: new WorkspaceQueue(),
});

/** A store that keeps fault files by brief name; `calls` lists every take. */
const setup = (files: Record<string, RunFault> = {}) => {
  const faults = new Map(Object.entries(files));
  const calls: string[] = [];
  const context = contextOf({
    takeRunFault: async (workspace: string, briefId: string, op: string) => {
      calls.push(`${workspace} ${briefId} ${op}`);
      const fault = faults.get(briefId) ?? null;
      faults.delete(briefId);
      return ok(fault);
    },
  });
  return { context, faults, calls };
};

/** A sleep that returns at once and records what it was asked for. */
const fakeSleep = () => {
  const slept: { ms: number; signal: AbortSignal | undefined }[] = [];
  const sleep = async (ms: number, signal?: AbortSignal): Promise<void> => {
    slept.push({ ms, signal });
  };
  return { slept, sleep };
};

/** A provider limit whose retry time is so many milliseconds after `NOW`. */
const until = (ms: number): RunFault => ({
  class: "provider_limit",
  retry_at: new Date(NOW.getTime() + ms).toISOString(),
});

describe("runFaultOfRun", () => {
  it("takes the brief's fault file as the fault of a failed run", async () => {
    const { context, faults, calls } = setup({ "1.2": LIMIT, "1.1": LIMIT });
    expect(await runFaultOfRun(context, AT, ran(1))).toStrictEqual(LIMIT);
    expect(calls).toEqual([`${WS} 1.2 ${OP}`]);
    expect([...faults.keys()]).toEqual(["1.1"]);
  });

  it("asks for the file under the brief's own name and operation", async () => {
    const { context, calls } = setup({ "plan-1": LIMIT });
    const at = { ...AT, briefId: "plan-1", operation: "plan_invention" };
    expect(await runFaultOfRun(context, at, ran(1))).toStrictEqual(LIMIT);
    expect(calls).toEqual([`${WS} plan-1 plan_invention`]);
  });

  it("lets the file win over the run's own refusal", async () => {
    const { context } = setup({ "1.2": LIMIT });
    const short = notRun(refusal({ fault: "memory_short" }, "Only 1 MiB"));
    expect(await runFaultOfRun(context, AT, short)).toStrictEqual(LIMIT);
  });

  it("judges a run that could not start by its refusal when there is no file", async () => {
    const { context, calls } = setup();
    const short = notRun(refusal({ fault: "memory_short" }, "Only 1 MiB"));
    expect(await runFaultOfRun(context, AT, short)).toStrictEqual({
      class: "host_short",
      detail: "Only 1 MiB",
    });
    const missing = new AnalysisInputError(OP, { userMessage: "ENOENT" });
    expect(await runFaultOfRun(context, AT, notRun(missing))).toBeUndefined();
    const cancelled = notRun(new AnalysisCancelledError(OP));
    expect(await runFaultOfRun(context, AT, cancelled)).toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it("takes and drops a stale file when the run exited with zero", async () => {
    const { context, faults, calls } = setup({ "1.2": LIMIT });
    expect(await runFaultOfRun(context, AT, ran(0))).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(faults.size).toBe(0);
  });

  it("drains a fault left during cancellation without scheduling a retry", async () => {
    const { context, faults } = setup({ "1.2": LIMIT });
    const cancelled = notRun(new AnalysisCancelledError(OP));
    expect(await runFaultOfRun(context, AT, cancelled)).toBeUndefined();
    expect(faults.size).toBe(0);
  });

  it("keeps the refusal when the optional fault reader rejects", async () => {
    const context = contextOf({
      takeRunFault: async () => {
        throw new Error("unavailable");
      },
    });
    const short = notRun(refusal({ fault: "host_short" }, "No memory"));
    expect(await runFaultOfRun(context, AT, short)).toEqual({
      class: "host_short",
      detail: "No memory",
    });
  });

  it("keeps the file's fault for a run that timed out or was killed", async () => {
    const timedOut = setup({ "1.2": LIMIT });
    const late = await runFaultOfRun(timedOut.context, AT, ran(null, true));
    expect(late).toStrictEqual(LIMIT);
    const killed = setup({ "1.2": LIMIT });
    const dead = await runFaultOfRun(killed.context, AT, ran(null));
    expect(dead).toStrictEqual(LIMIT);
  });

  it("is undefined for a failed run that left no file, and still looks", async () => {
    const { context, calls } = setup();
    expect(await runFaultOfRun(context, AT, ran(1))).toBeUndefined();
    expect(await runFaultOfRun(context, AT, ran(null, true))).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it("works with a store that keeps no fault files", async () => {
    const context = contextOf({});
    expect(await runFaultOfRun(context, AT, ran(1))).toBeUndefined();
    const locked = notRun(refusal({ fault: "ledger_locked" }, "Timed out"));
    expect(await runFaultOfRun(context, AT, locked)).toStrictEqual({
      class: "workspace_busy",
      detail: "Timed out",
    });
  });

  it("reads a take that fails as no file", async () => {
    const context = contextOf({
      takeRunFault: async () =>
        err(new AnalysisInputError(OP, { userMessage: "Cannot read" })),
    });
    expect(await runFaultOfRun(context, AT, ran(1))).toBeUndefined();
    const locked = notRun(refusal({ fault: "ledger_locked" }, "Timed out"));
    const fault = await runFaultOfRun(context, AT, locked);
    expect(fault?.class).toBe("workspace_busy");
  });
});

describe("submissionFault", () => {
  it("is undefined for a submission IA accepted", () => {
    expect(submissionFault(ok({} as InventionResult))).toBeUndefined();
  });

  it("is the fault of a refusal that is not the node's", () => {
    const open = refusal({ rule: "decomposition_open" }, "Node 1.1 is open.");
    expect(submissionFault(err(open))).toStrictEqual({
      class: "workspace_busy",
      detail: "Node 1.1 is open.",
    });
    const flaky = refusal({ fault: "flaky_test" }, "2 of 5 runs failed.");
    expect(submissionFault(err(flaky))?.class).toBe("flaky_test");
  });

  it("is undefined for a decision fault and for a plain refusal", () => {
    const wrong = refusal({ rule: "undeclared_dependency" }, "imports 1.2");
    expect(submissionFault(err(wrong))).toBeUndefined();
    const weak = refusal({ rule: "tests_not_red" }, "the tests were not red");
    expect(submissionFault(err(weak))).toBeUndefined();
    const plain = new AnalysisInputError(OP, { userMessage: "usage limit" });
    expect(submissionFault(err(plain))).toBeUndefined();
  });
});

describe("stalledFields", () => {
  it("gives the fault's text as the reason and the mark without it", () => {
    expect(stalledFields("1.2", LIMIT)).toStrictEqual({
      reason: "Claude AI usage limit reached|1795791600",
      stalled: { class: "provider_limit", retry_at: LIMIT.retry_at },
    });
  });

  it("gives the note as the reason of a fault that has no text", () => {
    const fault: RunFault = { class: "workspace_busy" };
    expect(stalledFields("plan-node", fault)).toStrictEqual({
      reason: stalledNote("plan-node", fault),
      stalled: { class: "workspace_busy" },
    });
    expect(stalledFields("1", fault).reason).toContain("Node 1: ");
  });
});

describe("stalledOutcome", () => {
  const seen: Seen = {
    costs: { spend: SPEND, byModel: { sonnet: SPEND } },
    models: ["sonnet"],
    log: "/logs/attempt-1.log",
  };

  it("keeps the spend, the models and the log, and marks the row stalled", () => {
    const row = stalledOutcome(JOB, 0, LIMIT, seen);
    expect(row).toStrictEqual({
      node_id: "1.2",
      attempts: 0,
      passed: false,
      reason: "Claude AI usage limit reached|1795791600",
      spend: SPEND,
      spend_by_model: { sonnet: SPEND },
      models: ["sonnet"],
      log: "/logs/attempt-1.log",
      stalled: { class: "provider_limit", retry_at: LIMIT.retry_at },
    });
  });

  it("carries no not_started mark, no decision fault and no removed files", () => {
    const row = stalledOutcome(JOB, 1, LIMIT, seen);
    expect("not_started" in row).toBe(false);
    expect("decision_fault" in row).toBe(false);
    expect("removed" in row).toBe(false);
    expect(row.attempts).toBe(1);
  });

  it("uses the note as the reason of a fault without a detail", () => {
    const fault: RunFault = { class: "host_short" };
    const row = stalledOutcome(JOB, 2, fault, { costs: {}, models: [] });
    expect(row).toStrictEqual({
      node_id: "1.2",
      attempts: 2,
      passed: false,
      reason: stalledNote("1.2", fault),
      stalled: { class: "host_short" },
    });
  });
});

describe("waitForRetry", () => {
  const clock = (): Date => NOW;

  it("sleeps until the retry time plus the grace and answers true", async () => {
    const { slept, sleep } = fakeSleep();
    const { signal } = new AbortController();
    const wait = { maxWaitMs: HOUR_MS, sleep, now: clock, signal };
    expect(await waitForRetry(until(600_000), wait)).toBe(true);
    expect(slept).toEqual([{ ms: 600_000 + RETRY_GRACE_MS, signal }]);
  });

  it("waits a retry time that is exactly the cap away", async () => {
    const { slept, sleep } = fakeSleep();
    const wait = { maxWaitMs: HOUR_MS, sleep, now: clock };
    expect(await waitForRetry(until(HOUR_MS), wait)).toBe(true);
    expect(slept.map((entry) => entry.ms)).toEqual([HOUR_MS + RETRY_GRACE_MS]);
  });

  it("sleeps the grace alone once the retry time has passed", async () => {
    const { slept, sleep } = fakeSleep();
    const wait = { maxWaitMs: HOUR_MS, sleep, now: clock };
    expect(await waitForRetry(until(-60_000), wait)).toBe(true);
    expect(slept.map((entry) => entry.ms)).toEqual([RETRY_GRACE_MS]);
  });

  it("answers false without sleeping when there is nothing to wait for", async () => {
    const { slept, sleep } = fakeSleep();
    const wait = { maxWaitMs: HOUR_MS, sleep, now: clock };
    expect(await waitForRetry({ class: "provider_limit" }, wait)).toBe(false);
    expect(await waitForRetry({ class: "host_short" }, wait)).toBe(false);
    expect(await waitForRetry(until(HOUR_MS + 1), wait)).toBe(false);
    const none = { maxWaitMs: 0, sleep, now: clock };
    expect(await waitForRetry(until(-60_000), none)).toBe(false);
    expect(slept).toEqual([]);
  });

  it("answers false without sleeping when the caller already aborted", async () => {
    const { slept, sleep } = fakeSleep();
    const signal = AbortSignal.abort();
    const wait = { maxWaitMs: HOUR_MS, sleep, now: clock, signal };
    expect(await waitForRetry(until(600_000), wait)).toBe(false);
    expect(slept).toEqual([]);
  });

  it("answers false when the caller aborts during the sleep", async () => {
    const rejecting = new AbortController();
    const rejected = await waitForRetry(until(600_000), {
      maxWaitMs: HOUR_MS,
      now: clock,
      signal: rejecting.signal,
      sleep: async () => {
        rejecting.abort();
        throw new Error("The sleep was aborted");
      },
    });
    expect(rejected).toBe(false);
    const returning = new AbortController();
    const returned = await waitForRetry(until(600_000), {
      maxWaitMs: HOUR_MS,
      now: clock,
      signal: returning.signal,
      sleep: async () => returning.abort(),
    });
    expect(returned).toBe(false);
  });

  it("passes on a sleep that fails for another reason", async () => {
    const broken = waitForRetry(until(600_000), {
      maxWaitMs: HOUR_MS,
      now: clock,
      sleep: async () => {
        throw new Error("timer broke");
      },
    });
    await expect(broken).rejects.toThrow("timer broke");
  });

  it("uses the real clock and a real timer an abort ends", async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    const fault: RunFault = { class: "provider_limit", retry_at: soon };
    const controller = new AbortController();
    const { signal } = controller;
    const waiting = waitForRetry(fault, { maxWaitMs: HOUR_MS, signal });
    controller.abort();
    expect(await waiting).toBe(false);
  });
});
