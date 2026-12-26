import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import type { RunJournalContext } from "./InventionRunJournal.js";
import { addToolCosts, recordToolRun } from "./InventionToolCosts.js";

const WS = "/work/tool-costs";
const CALL = { operation: "dispatch_invention", workspace: WS, apply: true };
const SPEND = { usd: 0, runs: 1, input_tokens: 4, output_tokens: 1 };
const PROBLEM = "costs.json is unusable (bad).";

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));
/** A leaf one haiku run built, for `usd` dollars. */
const haikuLeaf = (node_id: string, usd: number) => ({
  node_id,
  attempts: 1,
  passed: true,
  models: ["haiku"],
  spend: { ...SPEND, usd },
  spend_by_model: { haiku: { ...SPEND, usd } },
});
const glue = { node_id: "1", attempts: 1, passed: true, glue: true as const };
const result = (fields: object) => ({
  ok: true as const,
  value: { name: "T", ...fields } as unknown as InventionResult,
});

/** `problem` says why the history is unusable, `fail` names the ports that refuse, `bare` is a store with no ports. */
interface Options {
  readonly history?: InventionCostHistory;
  readonly problem?: string;
  readonly fail?: readonly "costs"[];
  readonly bare?: boolean;
}

/** A store that keeps the cost history and the journal batches in memory, and counts its calls. */
const setup = (options: Options = {}) => {
  let costs = options.history ?? EMPTY_COST_HISTORY;
  const calls = { reads: 0, writes: 0 };
  const batches: InventionRunRow[][] = [];
  const ports = {
    readCostHistory: async () => {
      calls.reads += 1;
      const { problem } = options;
      return ok({ history: costs, ...(problem !== undefined && { problem }) });
    },
    writeCostHistory: async (_ws: string, next: InventionCostHistory) => {
      calls.writes += 1;
      if (options.fail?.includes("costs") === true) return refusal("ENOSPC");
      costs = next;
      return ok(null);
    },
    appendRunRows: async (_ws: string, rows: readonly InventionRunRow[]) => {
      batches.push([...rows]);
      return ok(null);
    },
  };
  const store = options.bare === true ? {} : ports;
  const context = { store } as unknown as RunJournalContext;
  return { context, calls, batches, costs: () => costs };
};

describe("addToolCosts", () => {
  const history: InventionCostHistory = {
    planner: { usd: 1, runs: 2 },
    builder: { usd: 3, runs: 4 },
    builder_by_model: { haiku: { usd: 1, runs: 2, passed: 1 } },
  };

  it("adds a dispatch call's spend to the history, per kind and per model", async () => {
    const run = setup({ history });
    const entries = { dispatched: [haikuLeaf("1.1", 0.5), glue] };
    expect(await addToolCosts(run.context, WS, entries)).toEqual([]);
    expect(run.costs()).toEqual({
      planner: { usd: 1, runs: 2 },
      builder: { usd: 3.5, runs: 5 },
      builder_by_model: { haiku: { usd: 1.5, runs: 3, passed: 2 } },
    });
  });

  it("adds a plan call's spend and the node its model decided", async () => {
    const run = setup();
    const planned = [
      {
        node_id: "1",
        attempts: 1,
        decided: "split" as const,
        model: "opus",
        spend: { ...SPEND, usd: 0.25 },
        spend_by_model: { opus: { ...SPEND, usd: 0.25 } },
      },
    ];
    expect(await addToolCosts(run.context, WS, { planned })).toEqual([]);
    const opus = { usd: 0.25, runs: 1, decided: 1, leaves: 0, faulted: 0 };
    expect(run.costs()).toEqual({
      planner: { usd: 0.25, runs: 1 },
      builder: { usd: 0, runs: 0 },
      planner_by_model: { opus },
    });
  });

  it("reads and writes nothing when no entry spent", async () => {
    const run = setup({ history });
    const unpaid = { node_id: "1.1", attempts: 1, passed: false };
    const entries = { planned: [], dispatched: [unpaid, glue] };
    expect(await addToolCosts(run.context, WS, entries)).toEqual([]);
    expect(await addToolCosts(run.context, WS, {})).toEqual([]);
    expect(run.calls).toEqual({ reads: 0, writes: 0 });
    expect(run.costs()).toBe(history);
  });

  it("reports an unusable history and rewrites it with the call's spend", async () => {
    const run = setup({ problem: PROBLEM });
    const entries = { dispatched: [haikuLeaf("1.1", 0.5)] };
    expect(await addToolCosts(run.context, WS, entries)).toEqual([PROBLEM]);
    expect(run.costs().builder).toEqual({ usd: 0.5, runs: 1 });
  });

  it("reports a history that cannot be written and leaves it as it was", async () => {
    const run = setup({ history, fail: ["costs"] });
    const entries = { dispatched: [haikuLeaf("1.1", 0.5)] };
    const notes = await addToolCosts(run.context, WS, entries);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("The cost history could not be written");
    expect(run.costs()).toBe(history);
  });

  it("counts both of two calls that end together", async () => {
    const run = setup();
    await Promise.all([
      addToolCosts(run.context, WS, { dispatched: [haikuLeaf("1.1", 0.5)] }),
      addToolCosts(run.context, WS, { dispatched: [haikuLeaf("1.2", 0.5)] }),
    ]);
    expect(run.costs().builder).toEqual({ usd: 1, runs: 2 });
    expect(run.costs().builder_by_model?.haiku?.passed).toBe(2);
  });
});

describe("recordToolRun", () => {
  it("adds costs without journaling the workflow's settled entries again", async () => {
    const run = setup();
    const done = result({ dispatched: [haikuLeaf("1.1", 0.5), glue] });
    expect(await recordToolRun(run.context, CALL, done)).toBe(done);
    expect(run.batches).toEqual([]);
    expect(run.costs().builder).toEqual({ usd: 0.5, runs: 1 });
  });

  it("records nothing for a preview", async () => {
    const run = setup();
    const listed = { node_id: "1.1", attempts: 0, passed: false, reason: "b" };
    const preview = result({ dispatched: [listed] });
    const call = { ...CALL, apply: false };
    expect(await recordToolRun(run.context, call, preview)).toBe(preview);
    expect(run.batches).toEqual([]);
    expect(run.calls).toEqual({ reads: 0, writes: 0 });
  });

  it("records nothing for a failed call", async () => {
    const run = setup();
    const failed = refusal("no invention yet");
    const recorded = await recordToolRun(run.context, CALL, failed);
    expect(recorded).toBe(failed);
    expect(run.batches).toEqual([]);
    expect(run.calls).toEqual({ reads: 0, writes: 0 });
  });

  it("adds what the history read reported when only that went wrong", async () => {
    const run = setup({ problem: PROBLEM });
    const done = result({ dispatched: [haikuLeaf("1.1", 0.5)] });
    const recorded = await recordToolRun(run.context, CALL, done);
    if (!recorded.ok) throw recorded.error;
    expect(recorded.value.limitations).toEqual([PROBLEM]);
    expect(run.batches).toEqual([]);
  });

  it("preserves the workflow's journal failure when saving costs also fails", async () => {
    const run = setup({ fail: ["costs"] });
    const done = result({
      dispatched: [haikuLeaf("1.1", 0.5)],
      limitations: ["journal failure"],
    });
    const recorded = await recordToolRun(run.context, CALL, done);
    if (!recorded.ok) throw recorded.error;
    expect(recorded.value.limitations).toEqual([
      "journal failure",
      expect.stringContaining("cost history"),
    ]);
    expect(run.batches).toEqual([]);
  });

  it("returns the result itself for a store that keeps neither file", async () => {
    const run = setup({ bare: true });
    const done = result({ dispatched: [haikuLeaf("1.1", 0.5)] });
    expect(await recordToolRun(run.context, CALL, done)).toBe(done);
  });
});
