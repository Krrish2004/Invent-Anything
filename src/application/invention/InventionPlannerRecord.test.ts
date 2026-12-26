import { describe, expect, it } from "vitest";

import { plannerModelCosts } from "./InventionPlannerRecord.js";

type Planned = Parameters<typeof plannerModelCosts>[0];
type Dispatched = Parameters<typeof plannerModelCosts>[1];

const spend = (runs: number) => ({
  usd: 0.25 * runs,
  runs,
  input_tokens: 1,
  output_tokens: 1,
});

/** A planned entry: `model` decided the node as a leaf in one run, unless `over` says otherwise. */
const decision = (
  node_id: string,
  model: string,
  over: Record<string, unknown> = {},
) => ({
  node_id,
  attempts: 1,
  decided: "buildable",
  model,
  spend_by_model: { [model]: spend(1) },
  ...over,
});

/** A dispatched row: a failed build of the node, unless `over` says otherwise. */
const row = (node_id: string, over: Record<string, unknown> = {}) => ({
  node_id,
  attempts: 1,
  passed: false,
  ...over,
});

const fault = { decision_fault: true };
const pass = { passed: true };

/** `plannedAt` holds the tally's stamp of each planned entry; without it the tally kept no order. */
const costs = (
  planned: readonly object[],
  dispatched: readonly object[] = [],
  plannedAt?: readonly number[],
) =>
  plannerModelCosts(
    planned as unknown as Planned,
    dispatched as unknown as Dispatched,
    plannedAt,
  );

/** The `faulted` count of each model with a row. */
const faults = (...args: Parameters<typeof costs>) =>
  Object.fromEntries(
    Object.entries(costs(...args) ?? {}).map(([model, seen]) => [
      model,
      seen.faulted,
    ]),
  );

describe("plannerModelCosts leaves", () => {
  it("counts the nodes each model decided as buildable, apart from its other decisions", () => {
    const planned = [
      decision("1", "opus", { decided: "split" }),
      decision("1.1", "opus"),
      decision("1.2", "haiku"),
      decision("1.3", "haiku", { decided: "atomic_fact" }),
      decision("1.4", "haiku", { decided: null }),
    ];
    // Both counts are written without any build too, as `decided` is.
    expect(costs(planned)).toEqual({
      opus: { usd: 0.5, runs: 2, decided: 2, leaves: 1, faulted: 0 },
      haiku: { usd: 0.75, runs: 3, decided: 2, leaves: 1, faulted: 0 },
    });
  });

  it("writes the counters only for a model with a spend row", () => {
    const planned = [
      decision("1.1", "opus", { spend_by_model: { haiku: spend(2) } }),
    ];
    expect(costs(planned, [row("1.1", fault)])).toEqual({
      haiku: { usd: 0.5, runs: 2, decided: 0, leaves: 0, faulted: 0 },
    });
  });

  it("records nothing for a planner command, which has no model", () => {
    const planned = [{ node_id: "1.1", attempts: 1, decided: "buildable" }];
    expect(costs(planned, [row("1.1", fault)])).toBeUndefined();
  });
});

describe("plannerModelCosts decision faults in the tally's order", () => {
  it("charges a fault to the small model that decided first, not to the model that replanned", () => {
    // Round 1: haiku decides 1.1 and opus 1.2. The build of 1.1 fails on the decision, 1.2 passes,
    // so 1.1 is dispatched again and fails again. Round 2: opus replans 1.1 and it passes.
    const planned = [
      decision("1.1", "haiku"),
      decision("1.2", "opus"),
      // The replan: haiku is refused once, then opus decides the leaf again.
      decision("1.1", "opus", {
        attempts: 2,
        spend_by_model: { haiku: spend(1), opus: spend(1) },
      }),
    ];
    const dispatched = [
      row("1.1", fault),
      row("1.2", pass),
      row("1.1", fault),
      row("1.1", pass),
    ];
    expect(costs(planned, dispatched, [0, 0, 3])).toEqual({
      haiku: { usd: 0.5, runs: 2, decided: 1, leaves: 1, faulted: 2 },
      opus: { usd: 0.5, runs: 2, decided: 2, leaves: 2, faulted: 0 },
    });
    // Without the stamps the second fault would go to the second decision, the replanning model's.
    expect(faults(planned, dispatched)).toEqual({ haiku: 1, opus: 1 });
  });

  it("charges a fault after a replan to the model that replanned", () => {
    const planned = [
      decision("1.1", "haiku"),
      decision("1.1", "haiku"),
      decision("1.1", "opus"),
    ];
    const dispatched = [
      row("1.1", fault),
      row("1.1", fault),
      row("1.1", fault),
      row("1.1", fault),
      row("1.1", pass),
    ];
    // Two builds fail on haiku's first decision, one on its second, one on opus's.
    const byModel = costs(planned, dispatched, [0, 2, 3]);
    expect(byModel?.haiku).toMatchObject({ leaves: 2, faulted: 3 });
    expect(byModel?.opus).toMatchObject({ leaves: 1, faulted: 1 });
  });

  it("charges no model for a build that came before every decision of this run", () => {
    // An earlier run decided 1.1; this run's own decision of it comes after the failed build.
    const planned = [decision("1.1", "opus")];
    const dispatched = [row("1.1", fault), row("1.1", pass), row("2", fault)];
    expect(faults(planned, dispatched, [1])).toEqual({ opus: 0 });
  });

  it("gives a glue row and a row that never started no fault", () => {
    const planned = [decision("1.1", "haiku"), decision("1.1", "opus")];
    const dispatched = [
      row("1.1", { glue: true, decision_fault: true }),
      row("1.1", { not_started: true, decision_fault: true }),
      row("1.1", fault),
    ];
    expect(faults(planned, dispatched, [0, 3])).toEqual({ haiku: 1, opus: 0 });
  });
});

describe("plannerModelCosts decision faults without an order", () => {
  it("gives the j-th build of a node to its j-th buildable decision", () => {
    const planned = [decision("1.1", "haiku"), decision("1.1", "opus")];
    const dispatched = [row("1.1", fault), row("1.1", pass)];
    expect(faults(planned, dispatched)).toEqual({ haiku: 1, opus: 0 });
  });

  it("charges the node's last decision when it has more builds than decisions", () => {
    const planned = [
      decision("1.1", "haiku"),
      decision("1.1", "opus"),
      decision("1.2", "opus"),
    ];
    const dispatched = [
      // A build without a fault still takes the first decision's place.
      row("1.1"),
      row("1.1", fault),
      row("1.1", fault),
      row("1.2", fault),
      row("1.2", fault),
    ];
    expect(faults(planned, dispatched)).toEqual({ haiku: 0, opus: 4 });
  });

  it("gives a glue row and a row that never started no place and no fault", () => {
    const planned = [decision("1.1", "haiku"), decision("1.1", "opus")];
    const dispatched = [
      row("1.1", { glue: true }),
      row("1.1", { not_started: true, decision_fault: true }),
      row("1.1", fault),
    ];
    expect(faults(planned, dispatched)).toEqual({ haiku: 1, opus: 0 });
  });

  it("pairs builds with buildable decisions only, and charges no model for a node it did not decide", () => {
    const planned = [
      decision("1", "opus", { decided: "split" }),
      decision("1", "haiku"),
      decision("2", "opus"),
    ];
    const dispatched = [row("1", fault), row("3", fault)];
    expect(faults(planned, dispatched)).toEqual({ haiku: 1, opus: 0 });
  });

  it("uses the position when the stamps do not cover every planned entry", () => {
    const planned = [decision("1.1", "haiku"), decision("1.1", "opus")];
    const dispatched = [row("1.1", fault), row("1.1", fault)];
    expect(faults(planned, dispatched, [0])).toEqual({ haiku: 1, opus: 1 });
    // With a stamp for each entry, both builds came before the replan.
    expect(faults(planned, dispatched, [0, 2])).toEqual({ haiku: 2, opus: 0 });
  });
});
