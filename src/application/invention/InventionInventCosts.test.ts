import { describe, expect, it } from "vitest";

import {
  EMPTY_COST_HISTORY,
  inventionCostHistorySchema,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import { err, ok } from "../../domain/result.js";
import { loadCosts, saveCosts } from "./InventionInventCosts.js";
import type { Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const spend = (usd: number, runs = 1) => ({
  usd,
  runs,
  input_tokens: 1,
  output_tokens: 1,
});

const saved = async (tally: Partial<Tally>) => {
  let written: InventionCostHistory | undefined;
  const context = {
    store: {
      writeCostHistory: async (_ws: string, next: InventionCostHistory) => {
        written = next;
        return ok(null);
      },
    },
  } as unknown as InventionServiceContext;
  await saveCosts(context, "/ws", {
    planned: [],
    dispatched: [],
    ...tally,
  } as unknown as Tally);
  return written!;
};

describe("saveCosts per-model builder totals", () => {
  const dispatched = [
    {
      spend: spend(0.06, 2),
      spend_by_model: { haiku: spend(0.01), opus: spend(0.05) },
    },
    { spend: spend(0.02), spend_by_model: { haiku: spend(0.02) } },
  ] as unknown as Tally["dispatched"];

  it("adds this run's spend_by_model to the remembered totals", async () => {
    const history: InventionCostHistory = {
      ...EMPTY_COST_HISTORY,
      builder_by_model: { haiku: { usd: 0.1, runs: 2 } },
    };
    const next = await saved({ dispatched, history });
    expect(next.builder.runs).toBe(3);
    expect(next.builder_by_model?.haiku?.runs).toBe(4);
    expect(next.builder_by_model?.haiku?.usd).toBeCloseTo(0.13, 9);
    expect(next.builder_by_model?.opus).toEqual({ usd: 0.05, runs: 1 });
  });

  it("starts the per-model totals from an old history without them", async () => {
    const next = await saved({ dispatched });
    expect(Object.keys(next.builder_by_model ?? {}).sort()).toEqual([
      "haiku",
      "opus",
    ]);
  });

  it("leaves builder_by_model off when no entry names a model", async () => {
    const next = await saved({
      dispatched: [{ spend: spend(0.1) }] as unknown as Tally["dispatched"],
    });
    expect(next.builder.usd).toBe(0.1);
    expect(next).not.toHaveProperty("builder_by_model");
  });
});

const readingContext = (readCostHistory?: unknown) =>
  ({
    store: readCostHistory === undefined ? {} : { readCostHistory },
  }) as unknown as InventionServiceContext;

describe("loadCosts", () => {
  const history: InventionCostHistory = {
    planner: { usd: 1, runs: 2 },
    builder: { usd: 3, runs: 4 },
  };

  it("loads nothing when the store keeps no history", async () => {
    expect(await loadCosts(readingContext(), "/ws")).toEqual({});
  });

  it("loads the remembered history, with its problem when it has one", async () => {
    const read = async () => ok({ history });
    expect(await loadCosts(readingContext(read), "/ws")).toEqual({ history });
    const flawed = async () =>
      ok({ history: EMPTY_COST_HISTORY, problem: "unusable" });
    expect(await loadCosts(readingContext(flawed), "/ws")).toEqual({
      history: EMPTY_COST_HISTORY,
      historyProblem: "unusable",
    });
  });

  it("turns a failed read into a problem, never a stop", async () => {
    const failed = async () => err({ message: "disk gone" });
    const loaded = await loadCosts(readingContext(failed), "/ws");
    expect(loaded).not.toHaveProperty("history");
    expect(loaded.historyProblem).toBe(
      "The cost history could not be read (disk gone), so IA estimates without it.",
    );
  });
});

describe("saveCosts notes", () => {
  it("returns the history problem as a note, and none without one", async () => {
    const context = {
      store: { writeCostHistory: async () => ok(null) },
    } as unknown as InventionServiceContext;
    const tally = { planned: [], dispatched: [] } as unknown as Tally;
    expect(await saveCosts(context, "/ws", tally)).toEqual([]);
    expect(
      await saveCosts(context, "/ws", { ...tally, historyProblem: "bad" }),
    ).toEqual(["bad"]);
  });
});

describe("saveCosts passes per model", () => {
  it("records a pass for the last attempt's model of a passed leaf", async () => {
    const dispatched = [
      {
        passed: true,
        models: ["haiku", "opus"],
        spend: spend(0.06, 2),
        spend_by_model: { haiku: spend(0.01), opus: spend(0.05) },
      },
      {
        passed: false,
        models: ["haiku"],
        spend: spend(0.01),
        spend_by_model: { haiku: spend(0.01) },
      },
    ] as unknown as Tally["dispatched"];
    const next = await saved({ dispatched });
    expect(next.builder_by_model?.haiku?.passed).toBe(0);
    expect(next.builder_by_model?.opus?.passed).toBe(1);
  });
});

describe("saveCosts per-model planner totals", () => {
  const entry = (
    over: Record<string, unknown>,
    by: Record<string, number>,
  ) => ({
    node_id: "1",
    attempts: 1,
    decided: "split",
    spend_by_model: Object.fromEntries(
      Object.entries(by).map(([model, runs]) => [
        model,
        spend(0.1 * runs, runs),
      ]),
    ),
    ...over,
  });
  const planned = [
    // Refused twice by haiku, decided by sonnet's attempt: decided counts for sonnet only.
    entry({ attempts: 3, model: "sonnet" }, { haiku: 2, sonnet: 1 }),
    entry({ model: "haiku" }, { haiku: 1 }),
    entry({ decided: null, model: "haiku" }, { haiku: 2 }),
    entry({ not_started: true, decided: null, model: "haiku" }, { haiku: 1 }),
  ] as unknown as Tally["planned"];

  it("counts every attempt as a run and the decided node for its last attempt's model", async () => {
    const history: InventionCostHistory = {
      ...EMPTY_COST_HISTORY,
      planner_by_model: { haiku: { usd: 1, runs: 4, decided: 3 } },
    };
    const next = await saved({ planned, history });
    expect(next.planner_by_model?.haiku?.runs).toBe(9);
    expect(next.planner_by_model?.haiku?.decided).toBe(4);
    expect(next.planner_by_model?.sonnet).toEqual({
      usd: 0.1,
      runs: 1,
      decided: 1,
      leaves: 0,
      faulted: 0,
    });
  });

  it("leaves planner_by_model out without per-model spend", async () => {
    const next = await saved({
      planned: [{ node_id: "1", attempts: 1, decided: "split" }] as never,
    });
    expect(next.planner_by_model).toBeUndefined();
  });
});

describe("saveCosts leaves and decision faults per planner model", () => {
  const leaf = (node_id: string, model: string) => ({
    node_id,
    attempts: 1,
    decided: "buildable",
    model,
    spend_by_model: { [model]: spend(0.5) },
  });
  const build = (node_id: string, over: Record<string, unknown>) => ({
    node_id,
    attempts: 1,
    passed: false,
    ...over,
  });

  // A history written before v19: the haiku row has neither count.
  const history: InventionCostHistory = {
    ...EMPTY_COST_HISTORY,
    planner_by_model: { haiku: { usd: 1, runs: 4, decided: 3 } },
  };
  // Haiku decides 1.1 and its build fails on the decision. 1.2 passes, so 1.1 is dispatched
  // again and fails again before opus replans it.
  const planned = [
    leaf("1.1", "haiku"),
    leaf("1.2", "opus"),
    leaf("1.1", "opus"),
  ] as unknown as Tally["planned"];
  const dispatched = [
    build("1.1", { decision_fault: true }),
    build("1.2", { passed: true }),
    build("1.1", { decision_fault: true }),
    build("1.1", { passed: true }),
  ] as unknown as Tally["dispatched"];

  it("writes the leaves each model decided and the builds that failed on its decisions", async () => {
    // The stamps `recordPlanned` keeps: the replan was recorded after three builds.
    const plannedAt = [0, 0, 3];
    const next = await saved({ planned, dispatched, plannedAt, history });
    // Both faults are haiku's; without the stamps the second would go to opus, which replanned.
    expect(next.planner_by_model).toEqual({
      haiku: { usd: 1.5, runs: 5, decided: 4, leaves: 1, faulted: 2 },
      opus: { usd: 1, runs: 2, decided: 2, leaves: 2, faulted: 0 },
    });
    expect(inventionCostHistorySchema.safeParse(next).success).toBe(true);
  });

  it("writes the leaves and no fault for a run that built nothing", async () => {
    const next = await saved({ planned, history });
    expect(next.planner_by_model).toEqual({
      haiku: { usd: 1.5, runs: 5, decided: 4, leaves: 1, faulted: 0 },
      opus: { usd: 1, runs: 2, decided: 2, leaves: 2, faulted: 0 },
    });
  });
});
