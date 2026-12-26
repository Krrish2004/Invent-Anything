import { describe, expect, it } from "vitest";

import { err, ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  modelPasses,
  smallModelOf,
  smallModelPasses,
} from "./InventionPassTally.js";

type Entries = Parameters<typeof modelPasses>[0];

const entries = [
  { node_id: "1", attempts: 2, passed: true, models: ["haiku", "opus"] },
  { node_id: "2", attempts: 1, passed: true, models: ["haiku"] },
  { node_id: "3", attempts: 2, passed: false, models: ["haiku", "opus"] },
  { node_id: "4", attempts: 0, passed: false, not_started: true },
  {
    node_id: "5",
    attempts: 0,
    passed: false,
    models: ["haiku"],
    not_started: true,
  },
] as unknown as Entries;

describe("modelPasses decision faults", () => {
  it("counts a decision-fault attempt as a run and as faulted, never against the pass rate", () => {
    const faulted = [
      {
        node_id: "6",
        attempts: 1,
        passed: false,
        models: ["haiku"],
        decision_fault: true,
      },
      { node_id: "7", attempts: 1, passed: true, models: ["haiku"] },
    ] as unknown as Entries;
    expect(modelPasses(faulted).get("haiku")).toEqual({
      runs: 2,
      passed: 1,
      faulted: 1,
    });
  });
});

describe("modelPasses", () => {
  it("gives a pass to the last attempt's model of a passed leaf only", () => {
    expect([...modelPasses(entries)]).toEqual([
      ["haiku", { runs: 3, passed: 1 }],
      ["opus", { runs: 2, passed: 1 }],
    ]);
  });

  it("counts nothing for not-started entries or no entries", () => {
    expect(modelPasses([]).size).toBe(0);
    expect(
      modelPasses(entries.filter((e) => e.not_started === true)).size,
    ).toBe(0);
  });

  it("excludes a stalled leaf even when its builder ran and reported spend", () => {
    const stalled: Entries = [
      {
        node_id: "6",
        attempts: 1,
        passed: false,
        models: ["haiku"],
        spend: { usd: 1, runs: 1, input_tokens: 2, output_tokens: 3 },
        stalled: { class: "workspace_busy" },
      },
    ];
    expect(modelPasses([...entries, ...stalled])).toEqual(modelPasses(entries));
  });
});

describe("smallModelPasses", () => {
  it("tallies the small model when it ran", () => {
    expect(smallModelPasses(entries, "haiku")).toEqual({
      model: "haiku",
      passed: 1,
      runs: 3,
    });
  });

  it("is absent without a small model or when it did not run", () => {
    expect(smallModelPasses(entries, undefined)).toBeUndefined();
    expect(smallModelPasses(entries, "sonnet")).toBeUndefined();
  });
});

describe("smallModelOf", () => {
  const contextOf = (readConfig: unknown) =>
    ({ store: { readConfig } }) as unknown as InventionServiceContext;

  it("reads the builder's small model from the config", async () => {
    const read = async () => ok({ builder: { small_model: "haiku" } });
    expect(await smallModelOf(contextOf(read), "/ws")).toBe("haiku");
  });

  it("is absent without a config, a failed read or a small model", async () => {
    expect(await smallModelOf(contextOf(undefined), "/ws")).toBeUndefined();
    const failed = async () => err({ message: "x" });
    expect(await smallModelOf(contextOf(failed), "/ws")).toBeUndefined();
    const plain = async () => ok({ builder: {} });
    expect(await smallModelOf(contextOf(plain), "/ws")).toBeUndefined();
  });
});
