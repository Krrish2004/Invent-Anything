import { describe, expect, it } from "vitest";
import { orderUnits } from "./inventionDependencyGraph.js";

const files = (...paths: string[]) => paths.map((path) => ({ path, loc: 10 }));
const imp = (rec: Record<string, string[]>) => new Map(Object.entries(rec));

describe("orderUnits", () => {
  it("orders dependencies first with a stable path tie-break", () => {
    const out = orderUnits(
      files("c.ts", "a.ts", "b.ts"),
      imp({ "a.ts": ["c.ts"] }),
    );
    expect(out.units.map((u) => u.paths)).toEqual([
      ["b.ts"],
      ["c.ts"],
      ["a.ts"],
    ]);
    expect(out.edges).toEqual([[2, 1]]);
  });

  it("collapses cycles into one unit and sums loc", () => {
    const out = orderUnits(
      files("a.ts", "b.ts", "c.ts"),
      imp({ "a.ts": ["b.ts"], "b.ts": ["a.ts"], "c.ts": ["a.ts"] }),
    );
    expect(out.units).toEqual([
      { paths: ["a.ts", "b.ts"], loc: 20 },
      { paths: ["c.ts"], loc: 10 },
    ]);
    expect(out.edges).toEqual([[1, 0]]);
  });

  it("ignores unknown imports, self imports and duplicates", () => {
    const out = orderUnits(
      files("a.ts", "b.ts"),
      imp({ "a.ts": ["x.ts", "a.ts", "b.ts", "b.ts"] }),
    );
    expect(out.edges).toEqual([[1, 0]]);
    expect(out.units.map((u) => u.paths)).toEqual([["b.ts"], ["a.ts"]]);
  });

  it("is independent of insertion order", () => {
    const names = ["d.ts", "a.ts", "c.ts", "b.ts"];
    const a = orderUnits(
      files(...names),
      new Map([
        ["a.ts", ["b.ts"]],
        ["d.ts", ["c.ts", "a.ts"]],
      ]),
    );
    const b = orderUnits(
      files(...[...names].reverse()),
      new Map([
        ["d.ts", ["a.ts", "c.ts"]],
        ["a.ts", ["b.ts"]],
      ]),
    );
    expect(b).toEqual(a);
  });

  it("handles a very deep chain without recursion", () => {
    const n = 50000;
    const names = Array.from(
      { length: n },
      (_, i) => `f${String(i).padStart(6, "0")}.ts`,
    );
    const map = new Map(
      names.slice(1).map((p, i) => [p, [names[i] as string]]),
    );
    const out = orderUnits(files(...names), map);
    expect(out.units).toHaveLength(n);
    expect(out.edges.every(([from, to]) => to < from)).toBe(true);
  });

  it("returns nothing for no files", () => {
    expect(orderUnits([], new Map())).toEqual({ units: [], edges: [] });
  });
});
