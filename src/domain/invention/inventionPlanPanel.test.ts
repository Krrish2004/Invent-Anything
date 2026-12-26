import { describe, expect, it } from "vitest";
import {
  PANEL_SUMMARY_LIMIT,
  panelApplies,
  panelSettings,
  planPanelSchema,
  plannedPanelSchema,
  type PlanPanel,
  type PlannedPanel,
} from "./inventionPlanPanel.js";

const accepts = (input: unknown) => planPanelSchema.safeParse(input).success;

describe("plan panel schema", () => {
  it("defaults to three answers for the root and its two children", () => {
    expect(planPanelSchema.parse({})).toEqual({ size: 3, depth: 1 });
    expect(planPanelSchema.parse({ size: 5 })).toEqual({ size: 5, depth: 1 });
    expect(planPanelSchema.parse({ depth: 0 })).toEqual({ size: 3, depth: 0 });
  });

  it("bounds size to 1..5", () => {
    expect(accepts({ size: 1 })).toBe(true);
    expect(accepts({ size: 5 })).toBe(true);
    expect(accepts({ size: 0 })).toBe(false);
    expect(accepts({ size: 6 })).toBe(false);
    expect(accepts({ size: 2.5 })).toBe(false);
  });

  it("bounds depth to 0..8", () => {
    expect(accepts({ depth: 0 })).toBe(true);
    expect(accepts({ depth: 8 })).toBe(true);
    expect(accepts({ depth: -1 })).toBe(false);
    expect(accepts({ depth: 9 })).toBe(false);
    expect(accepts({ depth: 1.5 })).toBe(false);
  });

  it("refuses a field it does not know", () => {
    expect(accepts({ size: 3, judge: "opus" })).toBe(false);
  });
});

describe("panelSettings", () => {
  const configured: PlanPanel = { size: 4, depth: 2 };
  const requested: PlanPanel = { size: 2, depth: 0 };

  it("lets the request win over the config", () => {
    expect(panelSettings(configured, requested)).toEqual(requested);
  });

  it("uses the config alone", () => {
    expect(panelSettings(configured, undefined)).toEqual(configured);
  });

  it("uses the request alone", () => {
    expect(panelSettings(undefined, requested)).toEqual(requested);
  });

  it("is undefined when neither is given", () => {
    expect(panelSettings(undefined, undefined)).toBeUndefined();
  });

  it("is undefined for a size of 1, also when the request turns the config's panel off", () => {
    expect(panelSettings({ size: 1, depth: 3 }, undefined)).toBeUndefined();
    expect(panelSettings(configured, { size: 1, depth: 1 })).toBeUndefined();
  });

  it("lets a request ask for a panel over a config of size 1", () => {
    expect(panelSettings({ size: 1, depth: 3 }, requested)).toEqual(requested);
  });
});

describe("panelApplies", () => {
  const ids = ["1", "1.2", "1.2.1"];
  const applies = (depth: number) =>
    ids.map((id) => panelApplies({ size: 3, depth }, id));

  it("takes only the root at depth 0", () => {
    expect(applies(0)).toEqual([true, false, false]);
  });

  it("takes the root and its children at depth 1", () => {
    expect(applies(1)).toEqual([true, true, false]);
    expect(panelApplies({ size: 3, depth: 1 }, "1.1")).toBe(true);
  });

  it("takes the grandchildren too at depth 2", () => {
    expect(applies(2)).toEqual([true, true, true]);
    expect(panelApplies({ size: 3, depth: 2 }, "1.2.1.1")).toBe(false);
  });

  it("takes no node without a panel", () => {
    expect(ids.map((id) => panelApplies(undefined, id))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("planned panel schema", () => {
  const report: PlannedPanel = {
    candidates: 3,
    valid: 2,
    chosen: "judge",
    summaries: ["simplest: atomic fact", "riskiest: refused: no", "x: y"],
  };
  const passes = (over: Record<string, unknown>) =>
    plannedPanelSchema.safeParse({ ...report, ...over }).success;

  it("keeps a report as it is", () => {
    expect(plannedPanelSchema.parse(report)).toEqual(report);
  });

  it("accepts each way a decision was reached and no other", () => {
    for (const chosen of ["judge", "only_valid", "first_valid", "single"])
      expect(passes({ chosen })).toBe(true);
    expect(passes({ chosen: "vote" })).toBe(false);
  });

  it("accepts five summaries and refuses a sixth", () => {
    const summaries = (count: number) =>
      Array.from({ length: count }, () => "simplest: atomic fact");
    expect(passes({ summaries: summaries(5) })).toBe(true);
    expect(passes({ summaries: summaries(6) })).toBe(false);
    expect(passes({ summaries: [] })).toBe(true);
  });

  it("bounds a summary to the summary limit", () => {
    expect(PANEL_SUMMARY_LIMIT).toBe(300);
    expect(passes({ summaries: ["x".repeat(300)] })).toBe(true);
    expect(passes({ summaries: ["x".repeat(301)] })).toBe(false);
  });

  it("refuses counts below zero, fractions and unknown fields", () => {
    expect(passes({ candidates: 0, valid: 0 })).toBe(true);
    expect(passes({ candidates: -1 })).toBe(false);
    expect(passes({ valid: 1.5 })).toBe(false);
    expect(passes({ judge_model: "opus" })).toBe(false);
  });
});
