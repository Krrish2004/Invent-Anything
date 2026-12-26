import { describe, expect, it } from "vitest";
import { smallLocLimit } from "./inventionSmallLoc.js";

const limit = (loc: number, runs: number, passed?: number) =>
  smallLocLimit(loc, "haiku", runs === 0 ? undefined : { runs, passed });

describe("smallLocLimit with decision faults", () => {
  it("judges the model on runs that were not planner mistakes", () => {
    const got = smallLocLimit(40, "haiku", { runs: 10, passed: 4, faulted: 5 });
    expect(got.limit).toBe(80);
    expect(got.reason).toBe(
      "haiku passed 4 of 5 judged runs (5 more failed on planner decisions and do not count), so leaves up to 80 lines start on it.",
    );
    expect(
      smallLocLimit(40, "haiku", { runs: 8, passed: 4, faulted: 4 }).limit,
    ).toBe(40);
  });
});

describe("smallLocLimit", () => {
  it("keeps small_loc without a record or with fewer than 5 runs", () => {
    expect(limit(40, 0).limit).toBe(40);
    expect(limit(40, 4, 4).limit).toBe(40);
    expect(smallLocLimit(40, "haiku", { runs: 9 }).limit).toBe(40);
  });

  it("doubles at 80% of 5 runs exactly, with a reason naming the record", () => {
    const got = limit(40, 5, 4);
    expect(got.limit).toBe(80);
    expect(got.reason).toBe(
      "haiku passed 4 of 5 recorded runs, so leaves up to 80 lines start on it.",
    );
  });

  it("keeps small_loc at 79% and between 50% and 80%", () => {
    expect(limit(40, 19, 15).limit).toBe(40);
    expect(limit(40, 10, 5).limit).toBe(40);
  });

  it("halves below 50%, never under 1", () => {
    expect(limit(40, 10, 4).limit).toBe(20);
    expect(limit(1, 10, 0).limit).toBe(1);
    expect(limit(3, 10, 0).limit).toBe(1);
  });

  it("caps the doubled limit at 120", () => {
    expect(limit(70, 10, 9).limit).toBe(120);
    expect(limit(70, 10, 9).reason).toContain("120 lines");
  });
});
