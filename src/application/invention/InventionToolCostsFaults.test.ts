import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import {
  journalEntries,
  type RunJournalContext,
} from "./InventionRunJournal.js";
import { addToolCosts, recordToolRun } from "./InventionToolCosts.js";

const WS = "/work/tool-faults";
const now = () => new Date("2026-11-27T10:00:00.000Z");
const PLAN = { operation: "plan_invention", workspace: WS, apply: true };
const BUILD = { operation: "dispatch_invention", workspace: WS, apply: true };
const SPEND = { usd: 0.25, runs: 1, input_tokens: 4, output_tokens: 1 };

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));
const result = (fields: object) => ({
  ok: true as const,
  value: { name: "T", ...fields } as unknown as InventionResult,
});
/** The result of a plan call in which `model` decided this node as a leaf, for 0.25 dollars. */
const leafPlanned = (node_id: string, model: string) =>
  result({
    planned: [
      {
        node_id,
        attempts: 1,
        decided: "buildable",
        model,
        spend: SPEND,
        spend_by_model: { [model]: SPEND },
      },
    ],
  });
/** The result of a dispatch call in which this leaf failed on the planner's decision, at no cost. */
const leafFaulted = (node_id: string) =>
  result({
    dispatched: [
      {
        node_id,
        attempts: 1,
        passed: false,
        reason: "imports 1.2, which the decision does not declare",
        decision_fault: true,
      },
    ],
  });

/** `journal: false` is a store that keeps no journal; `failRead` makes the journal unreadable. */
interface Options {
  readonly history?: InventionCostHistory;
  readonly journal?: boolean;
  readonly failRead?: boolean;
}

/** A store that keeps the cost history and the journal in memory, and counts its reads and writes. */
const setup = (options: Options = {}) => {
  let costs = options.history ?? EMPTY_COST_HISTORY;
  const calls = { journalReads: 0, costWrites: 0 };
  const rows: InventionRunRow[] = [];
  const store = {
    readCostHistory: async () => ok({ history: costs }),
    writeCostHistory: async (_ws: string, next: InventionCostHistory) => {
      calls.costWrites += 1;
      costs = next;
      return ok(null);
    },
    ...(options.journal !== false && {
      appendRunRows: async (_ws: string, added: readonly InventionRunRow[]) => {
        rows.push(...added);
        return ok(null);
      },
      readRunRows: async () => {
        calls.journalReads += 1;
        if (options.failRead === true) return refusal("EACCES");
        return ok({ rows });
      },
    }),
  };
  const context = { store } as unknown as RunJournalContext;
  return { context, calls, rows, costs: () => costs };
};

describe("addToolCosts with decision faults", () => {
  const history: InventionCostHistory = {
    planner: { usd: 1, runs: 4 },
    builder: { usd: 2, runs: 3 },
    planner_by_model: {
      opus: { usd: 1, runs: 4, decided: 3, leaves: 2, faulted: 1 },
    },
  };

  it("adds the faults to the planner model's totals and leaves the rest as it was", async () => {
    const run = setup({ history });
    const faults = new Map([["opus", 2]]);
    expect(await addToolCosts(run.context, WS, {}, faults)).toEqual([]);
    expect(run.costs()).toEqual({
      ...history,
      planner_by_model: {
        opus: { usd: 1, runs: 4, decided: 3, leaves: 2, faulted: 3 },
      },
    });
  });

  it("starts a row for a model the history does not know", async () => {
    const run = setup();
    const faults = new Map([["haiku", 1]]);
    await addToolCosts(run.context, WS, { dispatched: [] }, faults);
    expect(run.costs()).toEqual({
      ...EMPTY_COST_HISTORY,
      planner_by_model: { haiku: { usd: 0, runs: 0, faulted: 1 } },
    });
  });

  it("adds a call's spend and its faults in one write", async () => {
    const run = setup({ history });
    const paid = { node_id: "1.1", attempts: 2, passed: false, spend: SPEND };
    const faults = new Map([["opus", 1]]);
    await addToolCosts(run.context, WS, { dispatched: [paid] }, faults);
    expect(run.costs().builder).toEqual({ usd: 2.25, runs: 4 });
    expect(run.costs().planner_by_model?.opus?.faulted).toBe(2);
    expect(run.calls.costWrites).toBe(1);
  });

  it("writes nothing for no spend and no faults", async () => {
    const run = setup({ history });
    expect(await addToolCosts(run.context, WS, {}, new Map())).toEqual([]);
    expect(run.calls.costWrites).toBe(0);
    expect(run.costs()).toBe(history);
  });
});

const settled = async (
  context: RunJournalContext,
  call: typeof PLAN,
  done: ReturnType<typeof result>,
) => {
  await journalEntries(context, call, done.value, now);
  return recordToolRun(context, call, done);
};

describe("recordToolRun with decision faults", () => {
  it("charges a dispatch call's decision fault to the model that planned the leaf", async () => {
    const run = setup();
    await settled(run.context, PLAN, leafPlanned("1.1", "opus"));
    const done = leafFaulted("1.1");
    expect(await settled(run.context, BUILD, done)).toBe(done);
    expect(run.costs().planner_by_model).toEqual({
      opus: { usd: 0.25, runs: 1, decided: 1, leaves: 1, faulted: 1 },
    });
    expect(run.rows.map((row) => [row.kind, row.node_id, row.ok])).toEqual([
      ["planner", "1.1", true],
      ["builder", "1.1", false],
    ]);
    expect(run.calls).toEqual({ journalReads: 1, costWrites: 2 });
  });

  it("charges the model that decided the leaf last", async () => {
    const run = setup();
    await settled(run.context, PLAN, leafPlanned("1.1", "haiku"));
    await settled(run.context, PLAN, leafPlanned("1.1", "opus"));
    await settled(run.context, BUILD, leafFaulted("1.1"));
    const byModel = run.costs().planner_by_model;
    expect([byModel?.haiku?.faulted, byModel?.opus?.faulted]).toEqual([0, 1]);
  });

  it("charges no model for a leaf no planner run decided, and writes no history", async () => {
    const run = setup();
    const done = leafFaulted("1.1");
    expect(await settled(run.context, BUILD, done)).toBe(done);
    expect(run.calls).toEqual({ journalReads: 1, costWrites: 0 });
    expect(run.costs()).toBe(EMPTY_COST_HISTORY);
  });

  it("reads the journal only for a call that has a decision fault", async () => {
    const run = setup();
    await settled(run.context, PLAN, leafPlanned("1.1", "opus"));
    const red = { node_id: "1.1", attempts: 1, passed: false, reason: "red" };
    const done = result({ dispatched: [red] });
    await settled(run.context, BUILD, done);
    expect(run.calls.journalReads).toBe(0);
    expect(run.costs().planner_by_model?.opus?.faulted).toBe(0);
  });

  it("charges nothing when the journal cannot be read or the store keeps none", async () => {
    const broken = setup({ failRead: true });
    await settled(broken.context, PLAN, leafPlanned("1.1", "opus"));
    const done = leafFaulted("1.1");
    expect(await settled(broken.context, BUILD, done)).toBe(done);
    expect(broken.calls.journalReads).toBe(1);
    expect(broken.costs().planner_by_model?.opus?.faulted).toBe(0);
    const bare = setup({ journal: false });
    const again = leafFaulted("1.1");
    expect(await settled(bare.context, BUILD, again)).toBe(again);
    expect(bare.calls).toEqual({ journalReads: 0, costWrites: 0 });
  });
});
