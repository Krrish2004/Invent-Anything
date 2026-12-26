import { describe, expect, it } from "vitest";
import type { InventionCostHistory } from "./inventionCostHistory.js";
import { smallDepthFor } from "./inventionSmallDepth.js";

const record = (runs: number, decided: number): InventionCostHistory => ({
  planner: { usd: 0, runs },
  builder: { usd: 0, runs: 0 },
  planner_by_model: { haiku: { usd: 1, runs, decided } },
});

describe("smallDepthFor", () => {
  it("keeps the configured depth without history or with a default", () => {
    expect(smallDepthFor(4, undefined, "haiku").depth).toBe(4);
    expect(smallDepthFor(undefined, undefined, "haiku").depth).toBe(3);
  });
  it("keeps it below 5 runs", () => {
    expect(smallDepthFor(3, record(4, 4), "haiku").depth).toBe(3);
  });
  it("keeps it for another model", () => {
    expect(smallDepthFor(3, record(10, 10), "other").depth).toBe(3);
  });
  it("goes one shallower at exactly 90%", () => {
    const used = smallDepthFor(3, record(10, 9), "haiku");
    expect(used.depth).toBe(2);
    expect(used.reason).toContain("shallower");
  });
  it("keeps it at 89%", () => {
    expect(smallDepthFor(3, record(100, 89), "haiku").depth).toBe(3);
  });
  it("goes one deeper below 60% and caps at 16", () => {
    expect(smallDepthFor(3, record(10, 5), "haiku").depth).toBe(4);
    expect(smallDepthFor(16, record(10, 0), "haiku").depth).toBe(16);
  });
  it("keeps exactly 60%", () => {
    expect(smallDepthFor(3, record(10, 6), "haiku").depth).toBe(3);
  });
  it("never goes shallower than 2", () => {
    expect(smallDepthFor(2, record(10, 10), "haiku").depth).toBe(2);
  });
  it("says so when the depth is already at its floor", () => {
    const used = smallDepthFor(2, record(8, 8), "haiku");
    expect(used.depth).toBe(2);
    expect(used.reason).toBe(
      "2: 100% of 8 runs of haiku decided, but 2 is the shallowest depth (the root is never planned small).",
    );
    expect(used.reason).not.toContain("one level shallower");
  });
  it("says so when the depth is already at its cap", () => {
    const used = smallDepthFor(16, record(10, 0), "haiku");
    expect(used.depth).toBe(16);
    expect(used.reason).toContain("16 is the deepest depth");
    expect(used.reason).not.toContain("one level deeper");
  });
});
