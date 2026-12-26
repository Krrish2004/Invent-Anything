import { describe, expect, it } from "vitest";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import {
  BATCH,
  WS,
  report,
  request,
  staleSiblings,
  unbuiltChain,
  withReport,
  type Runner,
} from "../../../tests/fixtures/invention/batchRoundSetup.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";
import { inPool } from "./InventionRoundPlan.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";

const buildsOf = (ledger: InventionLedger | undefined) =>
  Object.fromEntries(
    Object.entries(ledger?.nodes ?? {}).map(([id, node]) => [id, node.build]),
  );
const RUNNER: Runner = { command: ["runner"], batch: BATCH };

describe("batched reverify rounds", () => {
  it("runs one command for two leaves and records both as batched", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(
      state,
      report({ "a.ts.test.ts": "passed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runReport).toHaveBeenCalledTimes(1);
    expect(state.runReport).toHaveBeenCalledWith(
      WS,
      ["runner", ...BATCH.args, "a.ts.test.ts", "b.ts.test.ts"],
      1000,
      undefined,
    );
    expect(state.runTest).not.toHaveBeenCalled();
    const builds = buildsOf(state.ledgers.get(WS));
    expect(builds["1.1"]).toMatchObject({
      passed: true,
      batched: true,
      test_command: ["runner", "a.ts.test.ts"],
    });
    expect(builds["1.2"]).toMatchObject({ passed: true, batched: true });
  });

  it("fails only the leaf whose test file failed", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(
      state,
      report({ "a.ts.test.ts": "failed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    const rebuilt = [...(result.value.rebuilt ?? [])].sort((x, y) =>
      x.node_id.localeCompare(y.node_id),
    );
    expect(rebuilt).toEqual([
      { node_id: "1.1", passed: false },
      { node_id: "1.2", passed: true },
    ]);
    const builds = buildsOf(state.ledgers.get(WS));
    expect(builds["1.1"]).toMatchObject({
      passed: false,
      exit_code: 1,
      batched: true,
    });
    expect(builds["1.2"]).toMatchObject({ passed: true, batched: true });
  });

  it("falls back to its own command for a leaf missing from the report", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(state, report({ "a.ts.test.ts": "passed" }));
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runTest).toHaveBeenCalledTimes(1);
    expect(state.runTest).toHaveBeenCalledWith(
      WS,
      ["runner", "b.ts.test.ts"],
      1000,
      undefined,
    );
    const builds = buildsOf(state.ledgers.get(WS));
    expect(builds["1.1"]).toMatchObject({ batched: true });
    expect(builds["1.2"]?.batched).toBeUndefined();
    expect(builds["1.2"]?.passed).toBe(true);
  });

  it("runs every leaf alone when the report is missing", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(state, null);
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runTest).toHaveBeenCalledTimes(2);
    const builds = buildsOf(state.ledgers.get(WS));
    expect(builds["1.1"]?.batched).toBeUndefined();
  });

  it("is unchanged without batch config", async () => {
    const state = await staleSiblings({ command: ["runner"] });
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runReport).not.toHaveBeenCalled();
    expect(state.runTest).toHaveBeenCalledTimes(2);
  });

  it("runs exclusive leaves in one combined run that needs no report", async () => {
    const state = await staleSiblings({ ...RUNNER, exclusive: "all" });
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runReport).not.toHaveBeenCalled();
    expect(state.runTest).toHaveBeenCalledTimes(1);
    expect(state.runTest).toHaveBeenCalledWith(
      WS,
      ["runner", "a.ts.test.ts", "b.ts.test.ts"],
      1000,
      undefined,
    );
    const builds = buildsOf(state.ledgers.get(WS));
    expect([builds["1.1"]?.batched, builds["1.2"]?.batched]).toEqual([
      true,
      true,
    ]);
  });

  it("falls back to one run per exclusive leaf when the combined run fails", async () => {
    const state = await staleSiblings({ ...RUNNER, exclusive: "all" });
    state.runTest.mockResolvedValueOnce({
      ok: true,
      value: {
        exit_code: 1,
        duration_ms: 1,
        timed_out: false,
        output_tail: "",
      },
    } as never);
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runTest).toHaveBeenCalledTimes(3);
    expect(result.value.phase).toBe("complete");
    expect(buildsOf(state.ledgers.get(WS))["1.1"]?.batched).toBeUndefined();
  });

  it("keeps going past a failed leaf in a batched round", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(
      state,
      report({ "a.ts.test.ts": "failed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(
      state.configured,
      request({ keep_going: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(2);
    expect(result.value.limitations?.[0]).toContain("1.1");
  });
});

describe("batched round width", () => {
  it("batches more leaves than the concurrency, in one run", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(
      state,
      report({ "a.ts.test.ts": "passed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(
      state.configured,
      request({ concurrency: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(state.runReport).toHaveBeenCalledTimes(1);
    expect(state.runTest).not.toHaveBeenCalled();
    expect(result.value.phase).toBe("complete");
  });

  it("keeps fallback runs within the concurrency", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(state, null);
    let running = 0;
    let peak = 0;
    state.runTest.mockImplementation(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((done) => setTimeout(done, 20));
      running -= 1;
      return {
        ok: true,
        value: {
          exit_code: 0,
          duration_ms: 1,
          timed_out: false,
          output_tail: "",
        },
      } as never;
    });
    await reverifyInWorkspace(state.configured, request({ concurrency: 1 }));
    expect(state.runTest).toHaveBeenCalledTimes(2);
    expect(peak).toBe(1);
  });
});

describe("batch prerun", () => {
  it("runs one batch up front that later rounds read from", async () => {
    const state = await staleSiblings(RUNNER);
    // 1.2 now waits for 1.1, so the leaves rebuild in two rounds of one.
    const depended = await changeInWorkspace(
      state.context,
      { operation: "test", workspace: WS },
      { kind: "depend", node_id: "1.2", on: "1.1" },
    );
    expect(depended.ok).toBe(true);
    withReport(
      state,
      report({ "a.ts.test.ts": "passed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt?.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(state.runReport).toHaveBeenCalledTimes(1);
    expect(state.runTest).not.toHaveBeenCalled();
    const builds = buildsOf(state.ledgers.get(WS));
    expect([builds["1.1"]?.batched, builds["1.2"]?.batched]).toEqual([
      true,
      true,
    ]);
  });
});

describe("batch prerun of waiting leaves", () => {
  it("covers leaves still waiting on an upstream round", async () => {
    const state = await unbuiltChain(RUNNER);
    withReport(
      state as never,
      report({ "a.test.ts": "passed", "b.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(
      state.configured,
      request({ include_unbuilt: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt?.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(state.runReport).toHaveBeenCalledTimes(1);
    expect(state.runTest).not.toHaveBeenCalled();
    expect(result.value.phase).toBe("complete");
  });
});

type Command = Parameters<typeof changeInWorkspace>[2];
const sources = [{ basis: "observed" as const, reference: "r" }];
const fact = (node_id: string): Command[] => [
  {
    kind: "record_knowledge",
    node_id,
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  },
  {
    kind: "decide",
    node_id,
    decision: { kind: "atomic_fact", statement: "holds", sources },
  },
];
/** Reopen a built leaf and split it over two facts: a never-built split that runs `glue <name>` itself. */
const neverBuiltSplit = (node_id: string, name: string): Command[] => [
  { kind: "decide", node_id, decision: { kind: "reopen" } },
  {
    kind: "decide",
    node_id,
    decision: {
      kind: "split",
      glue: "join",
      integration: "tests",
      test_command: ["glue", name],
      children: [
        { title: `First of ${name}`, goal: "f" },
        { title: `Second of ${name}`, goal: "s" },
      ],
    },
  },
  ...fact(`${node_id}.1`),
  ...fact(`${node_id}.2`),
];

describe("batched round of never-built splits", () => {
  it("runs each split's own test command instead of an empty batched run", async () => {
    const state = await staleSiblings(RUNNER);
    for (const command of [
      ...neverBuiltSplit("1.1", "left"),
      ...neverBuiltSplit("1.2", "right"),
    ]) {
      const changed = await changeInWorkspace(
        state.context,
        { operation: "test", workspace: WS },
        command,
      );
      expect(changed.ok, JSON.stringify(command)).toBe(true);
    }
    // A batched run of no test files reports nothing, which must not count as these splits passing.
    withReport(state, report({}));
    const result = await reverifyInWorkspace(
      state.configured,
      request({ include_unbuilt: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(2);
    expect(result.value.phase).toBe("complete");
    expect(state.runReport).not.toHaveBeenCalled();
    expect(state.runTest).toHaveBeenCalledTimes(2);
    for (const name of ["left", "right"])
      expect(state.runTest).toHaveBeenCalledWith(
        WS,
        ["glue", name],
        1000,
        undefined,
      );
    const builds = buildsOf(state.ledgers.get(WS));
    for (const id of ["1.1", "1.2"]) {
      expect(builds[id]).toMatchObject({ passed: true, exit_code: 0 });
      expect(builds[id]?.batched).toBeUndefined();
    }
    expect(builds["1.1"]?.test_command).toEqual(["glue", "left"]);
    expect(builds["1.2"]?.test_command).toEqual(["glue", "right"]);
  });
});

describe("batch command", () => {
  it("runs the batch with its own command while leaves keep the runner's", async () => {
    const state = await staleSiblings({
      command: ["runner"],
      batch: { ...BATCH, command: ["direct", "--fast"] },
    });
    withReport(
      state,
      report({ "a.ts.test.ts": "passed", "b.ts.test.ts": "passed" }),
    );
    const result = await reverifyInWorkspace(state.configured, request());
    if (!result.ok) throw result.error;
    expect(state.runReport).toHaveBeenCalledWith(
      WS,
      ["direct", "--fast", ...BATCH.args, "a.ts.test.ts", "b.ts.test.ts"],
      1000,
      undefined,
    );
    expect(buildsOf(state.ledgers.get(WS))["1.1"]).toMatchObject({
      batched: true,
      test_command: ["runner", "a.ts.test.ts"],
    });
  });
});

describe("inPool", () => {
  it("runs at most size tasks at once and keeps the order", async () => {
    let running = 0;
    let peak = 0;
    const out = await inPool([1, 2, 3, 4, 5], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
    expect(await inPool([], 3, async () => 1)).toEqual([]);
  });
});

describe("batched reverify progress", () => {
  it("emits prerun before and after the batched run, then round and built", async () => {
    const state = await staleSiblings(RUNNER);
    withReport(
      state,
      report({ "a.ts.test.ts": "passed", "b.ts.test.ts": "passed" }),
    );
    const events: InventionProgressEvent[] = [];
    const listening = {
      ...state.configured,
      progress: (e: InventionProgressEvent) => events.push(e),
    };
    const result = await reverifyInWorkspace(listening, request());
    if (!result.ok) throw result.error;
    const seen = events.map((e) => [e.event, e.done, e.total]);
    expect(seen.slice(0, 2)).toEqual([
      ["prerun", 0, 2],
      ["prerun", 2, 2],
    ]);
    expect(seen.filter(([e]) => e === "built")).toEqual([
      ["built", 1, 2],
      ["built", 2, 2],
    ]);
    expect(seen.at(-1)).toEqual(["round", 2, 2]);
  });
});
