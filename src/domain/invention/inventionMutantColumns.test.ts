import { describe, expect, it } from "vitest";
import { generateMutants } from "./inventionMutants.js";

describe("mutant columns", () => {
  it("records the column, original and replacement of each of two sites on a line", () => {
    const mutants = generateMutants("z.string().min(1).max(4000)", 100);
    expect(
      mutants.map((m) => [m.operator, m.column, m.original, m.replacement]),
    ).toEqual([
      ["n->n+1", 16, "1", "1 + 1"],
      ["n->n+1", 23, "4000", "4000 + 1"],
    ]);
    expect(mutants[0]?.text).not.toBe(mutants[1]?.text);
  });

  it("records a column for structural edits", () => {
    const [negate] = generateMutants("  if (ready) {", 100);
    expect(negate).toMatchObject({
      operator: "if-negate",
      column: 7,
      original: "ready",
      replacement: "!(ready)",
    });
  });
});
