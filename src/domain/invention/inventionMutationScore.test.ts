import { describe, expect, it } from "vitest";
import {
  inventionMutationIgnoreSchema,
  scoreWithIgnored,
} from "./inventionMutationScore.js";

const run = {
  mutants: 5,
  killed: 2,
  survivors: [
    { file: "a.ts", line: 3, operator: "==->!=" },
    { file: "a.ts", line: 9, operator: "if-negate" },
    { file: "b.ts", line: 3, operator: "==->!=" },
  ],
};

describe("scoreWithIgnored", () => {
  it("returns the run unchanged with no ignore entries", () => {
    expect(scoreWithIgnored(run, [])).toEqual({
      mutants: 5,
      killed: 2,
      ignored: 0,
    });
  });

  it("drops matching survivors from mutants but never from killed", () => {
    const ignore = [
      { file: "a.ts", line: 3, operator: "==->!=", reason: "equivalent" },
      { file: "b.ts", line: 3, operator: "==->!=", reason: "equivalent" },
      { file: "a.ts", line: 9, operator: "other", reason: "no match" },
    ];
    expect(scoreWithIgnored(run, ignore)).toEqual({
      mutants: 3,
      killed: 2,
      ignored: 2,
    });
  });

  it("counts a survivor once when several entries match it", () => {
    const entry = { file: "a.ts", line: 3, operator: "==->!=", reason: "x" };
    expect(scoreWithIgnored(run, [entry, entry]).ignored).toBe(1);
  });
});

describe("inventionMutationIgnoreSchema", () => {
  const ok = { file: "a.ts", line: 1, operator: "if-negate", reason: "r" };

  it("accepts a valid entry and rejects bad ones", () => {
    expect(inventionMutationIgnoreSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, line: 0 },
      { ...ok, line: 1.5 },
      { ...ok, reason: "" },
      { ...ok, reason: "x".repeat(501) },
      { ...ok, extra: 1 },
      { file: "a.ts", line: 1, operator: "x" },
    ])
      expect(inventionMutationIgnoreSchema.safeParse(bad).success).toBe(false);
  });
});
