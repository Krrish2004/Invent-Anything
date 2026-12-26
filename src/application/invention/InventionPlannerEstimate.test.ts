import { describe, expect, it, vi } from "vitest";

import { DEFAULT_PLANNER_MODEL } from "../../domain/invention/inventionModels.js";
import { err, ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { modelEstimate, nextPlannerModel } from "./InventionPlannerEstimate.js";

const WS = "/work/space";

/** A context whose store reads the config with this port, or has no such port. */
const contextOf = (readConfig?: unknown) =>
  ({
    store: readConfig === undefined ? {} : { readConfig },
  }) as unknown as InventionServiceContext;

/** A context whose config holds this planner, or no planner. */
const configured = (planner?: Record<string, unknown>) => {
  const config =
    planner === undefined
      ? {}
      : { planner: { timeout_ms: 1000, attempts: 2, ...planner } };
  return contextOf(async () => ok(config));
};

describe("nextPlannerModel", () => {
  it("is the preset planner's configured model", async () => {
    const context = configured({ preset: "claude", model: "sonnet" });
    expect(await nextPlannerModel(context, WS)).toBe("sonnet");
  });

  it("is the default planner model for a preset planner that names none", async () => {
    const context = configured({ preset: "claude" });
    expect(await nextPlannerModel(context, WS)).toBe(DEFAULT_PLANNER_MODEL);
  });

  it("stays the normal model when the planner has a small model", async () => {
    const context = configured({
      preset: "claude",
      model: "opus",
      small_model: "haiku",
    });
    expect(await nextPlannerModel(context, WS)).toBe("opus");
  });

  it("is nothing for a command planner, which carries no model", async () => {
    const command = configured({ command: ["plan"], model: "sonnet" });
    expect(await nextPlannerModel(command, WS)).toBeUndefined();
    // An explicit command wins over a preset, as it does when the planner runs.
    const both = configured({ command: ["plan"], preset: "claude" });
    expect(await nextPlannerModel(both, WS)).toBeUndefined();
  });

  it("is nothing without a planner or without a preset", async () => {
    expect(await nextPlannerModel(configured(), WS)).toBeUndefined();
    const neither = configured({ model: "sonnet" });
    expect(await nextPlannerModel(neither, WS)).toBeUndefined();
  });

  it("is nothing when the config cannot be read", async () => {
    const failed = contextOf(async () => err({ message: "disk gone" }));
    expect(await nextPlannerModel(failed, WS)).toBeUndefined();
    expect(await nextPlannerModel(contextOf(), WS)).toBeUndefined();
  });

  it("reads the config of the workspace it is given", async () => {
    const readConfig = vi.fn(async () => ok({}));
    await nextPlannerModel(contextOf(readConfig), WS);
    expect(readConfig).toHaveBeenCalledWith(WS, "invent");
  });
});

type Spent = Parameters<typeof modelEstimate>[0];

const spend = (usd: number, runs = 1) => ({
  usd,
  runs,
  input_tokens: 0,
  output_tokens: 0,
});

/** An entry that holds only what its attempts cost per model. */
const entry = (byModel: Record<string, ReturnType<typeof spend>>) => ({
  spend_by_model: byModel,
});

const history = {
  planner: { usd: 2, runs: 8 },
  builder: { usd: 1, runs: 2 },
  builder_by_model: { opus: { usd: 4, runs: 1 } },
  planner_by_model: {
    opus: { usd: 3, runs: 2 },
    haiku: { usd: 0, runs: 0 },
  },
};

interface Entries {
  readonly planned?: readonly object[];
  readonly dispatched?: readonly object[];
  readonly history?: object;
}

const tallyOf = (over: Entries) =>
  ({ planned: [], dispatched: [], ...over }) as unknown as Spent;

describe("modelEstimate", () => {
  it("is the mean of this run's planner runs on the model, each attempt a run", () => {
    const planned = [
      entry({ haiku: spend(0.25, 2), opus: spend(1) }),
      entry({ opus: spend(0.5) }),
      // A node the planner could not be asked about names no model.
      {},
    ];
    const tally = tallyOf({ planned, history });
    expect(modelEstimate(tally, "planner", "opus")).toBe(0.75);
    expect(modelEstimate(tally, "planner", "haiku")).toBe(0.125);
  });

  it("falls back to the model's remembered planner mean, then to nothing", () => {
    const tally = tallyOf({ planned: [entry({ sonnet: spend(9) })], history });
    expect(modelEstimate(tally, "planner", "opus")).toBe(1.5);
    expect(modelEstimate(tally, "planner", "haiku")).toBeUndefined();
    expect(modelEstimate(tallyOf({}), "planner", "opus")).toBeUndefined();
  });

  it("reads the dispatched entries and the builder's record for a builder run", () => {
    const tally = tallyOf({
      planned: [entry({ opus: spend(0.5) })],
      dispatched: [entry({ opus: spend(2) })],
      history,
    });
    expect(modelEstimate(tally, "builder", "opus")).toBe(2);
    expect(modelEstimate(tally, "planner", "opus")).toBe(0.5);
    const remembered = tallyOf({ history });
    expect(modelEstimate(remembered, "builder", "opus")).toBe(4);
    expect(modelEstimate(remembered, "builder", "haiku")).toBeUndefined();
  });

  it("finds nothing for a model named like a key every object inherits", () => {
    const tally = tallyOf({ planned: [entry({ opus: spend(1) })], history });
    expect(modelEstimate(tally, "planner", "toString")).toBeUndefined();
    expect(modelEstimate(tally, "builder", "constructor")).toBeUndefined();
  });
});
