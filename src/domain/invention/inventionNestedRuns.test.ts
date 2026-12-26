import { describe, expect, it } from "vitest";
import {
  nestedRunSchema,
  nestedSchema,
  spendByKindSchema,
  type NestedRun,
} from "./inventionNestedRuns.js";

const spend = { usd: 1.5, runs: 3, input_tokens: 10, output_tokens: 20 };

const minimal: NestedRun = {
  node_id: "1.1",
  path: "mm",
  pinned: false,
  moved: false,
};

const full: NestedRun = {
  node_id: "1.2.1",
  path: "drivers/gpu",
  phase: "complete",
  pinned: true,
  moved: true,
  reason: "the planner could not start",
  limitations: ["Node 1.2: build failed after 2 attempt(s): tests failed"],
  spend,
};

const without = (field: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(minimal).filter(([key]) => key !== field));

describe("nestedRunSchema", () => {
  it("parses a full row and a minimal row unchanged", () => {
    expect(nestedRunSchema.parse(full)).toStrictEqual(full);
    // Strict equality: an absent optional field stays absent, it is not set to undefined.
    expect(nestedRunSchema.parse(minimal)).toStrictEqual(minimal);
  });

  it("refuses an unknown key", () => {
    expect(nestedRunSchema.safeParse({ ...minimal, depth: 2 }).success).toBe(
      false,
    );
  });

  it.each(["node_id", "path", "pinned", "moved"])(
    "refuses a row without %s",
    (field) => {
      expect(nestedRunSchema.safeParse(without(field)).success).toBe(false);
    },
  );

  it("refuses a spend that is not a spend and a limitation that is not text", () => {
    expect(
      nestedRunSchema.safeParse({ ...minimal, spend: { usd: 1 } }).success,
    ).toBe(false);
    expect(
      nestedRunSchema.safeParse({ ...minimal, limitations: [1] }).success,
    ).toBe(false);
  });
});

describe("nestedSchema", () => {
  it("parses no rows and several rows in order", () => {
    expect(nestedSchema.parse([])).toEqual([]);
    expect(nestedSchema.parse([full, minimal])).toStrictEqual([full, minimal]);
  });

  it("refuses a list that holds a bad row", () => {
    expect(nestedSchema.safeParse([minimal, { node_id: "1.1" }]).success).toBe(
      false,
    );
  });
});

describe("spendByKindSchema", () => {
  const kinds = { planner: spend, builder: { ...spend, usd: 0.25 } };

  it("parses with and without the nested spend", () => {
    expect(spendByKindSchema.parse(kinds)).toStrictEqual(kinds);
    const withNested = { ...kinds, nested: { ...spend, usd: 4 } };
    expect(spendByKindSchema.parse(withNested)).toStrictEqual(withNested);
  });

  it("refuses an unknown kind and a missing builder", () => {
    expect(
      spendByKindSchema.safeParse({ ...kinds, verifier: spend }).success,
    ).toBe(false);
    expect(spendByKindSchema.safeParse({ planner: spend }).success).toBe(false);
  });
});
