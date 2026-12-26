import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import { err, ok } from "../../domain/result.js";
import type { Builder } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { routedBuilder, smallLocUsedOf } from "./InventionSmallLocRouting.js";

const WS = "/work/space";
const builder = (extra: Partial<Builder> = {}) =>
  ({
    preset: "claude",
    model: "sonnet",
    concurrency: 1,
    timeout_ms: 1,
    attempts: 1,
    ...extra,
  }) as Builder;
const good: InventionCostHistory = {
  planner: { usd: 0, runs: 0 },
  builder: { usd: 1, runs: 10 },
  builder_by_model: { haiku: { usd: 1, runs: 10, passed: 9 } },
};
const contextWith = (store: object) =>
  ({ store }) as unknown as InventionServiceContext;
const reading = (history: InventionCostHistory) =>
  contextWith({ readCostHistory: async () => ok({ history }) });

describe("routedBuilder", () => {
  it("leaves a builder without a small model as it is, with no limit", async () => {
    const plain = builder();
    expect(await routedBuilder(reading(good), WS, plain)).toEqual({
      builder: plain,
    });
  });

  it("uses 40 lines when small_loc is unset and there is no record", async () => {
    const routed = await routedBuilder(
      contextWith({}),
      WS,
      builder({ small_model: "haiku" }),
    );
    expect(routed.builder.small_loc).toBe(40);
    expect(routed.used?.limit).toBe(40);
  });

  it("keeps the configured size when the history cannot be read", async () => {
    const failing = contextWith({
      readCostHistory: async () =>
        err(new AnalysisInputError("invent", { userMessage: "disk gone" })),
    });
    const routed = await routedBuilder(
      failing,
      WS,
      builder({ small_model: "haiku", small_loc: 30 }),
    );
    expect(routed.used?.limit).toBe(30);
  });

  it("doubles the size on a good record", async () => {
    const routed = await routedBuilder(
      reading(good),
      WS,
      builder({ small_model: "haiku", small_loc: 30 }),
    );
    expect(routed.builder.small_loc).toBe(60);
    expect(routed.used?.reason).toContain("haiku passed 9 of 10");
  });
});

describe("smallLocUsedOf", () => {
  it("reports nothing without a configured builder, and the limit with one", async () => {
    expect(
      await smallLocUsedOf(contextWith({ readConfig: async () => ok({}) }), WS),
    ).toEqual({});
    const configured = contextWith({
      readConfig: async () =>
        ok({ builder: builder({ small_model: "haiku", small_loc: 30 }) }),
      readCostHistory: async () => ok({ history: good }),
    });
    expect((await smallLocUsedOf(configured, WS)).small_loc_used?.limit).toBe(
      60,
    );
  });
});
