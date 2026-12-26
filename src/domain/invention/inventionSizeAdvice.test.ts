import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  estimateRatio,
  estimateRatios,
  sizeAdvice,
} from "./inventionSizeAdvice.js";

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "ref" }],
};
const buildable = (estimated_loc: number): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc,
  depends_on: [],
});
const built = (loc: number): InventionBuild => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [],
  test_files: [],
  loc,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
const node = (
  node_id: string,
  decision: InventionDecision,
  build: InventionBuild | null = null,
): InventionNode => ({
  node_id,
  title: "t",
  goal: "g",
  knowledge,
  decision,
  build,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const samples = (pairs: [number, number][]): InventionNode[] =>
  pairs.map(([est, loc], i) => node(`1.${i + 1}`, buildable(est), built(loc)));
// The fixtures are flat sample sets, not reachable trees, so statuses are
// given directly: a built node is complete, an unbuilt one is ready to build.
const statusesOf = (ledger: InventionLedger) =>
  new Map(
    Object.values(ledger.nodes).map((entry) => [
      entry.node_id,
      entry.build === null
        ? ("ready_to_build" as const)
        : ("complete" as const),
    ]),
  );
const run = (ledger: InventionLedger, id?: string) => {
  const statuses = statusesOf(ledger);
  return id === undefined
    ? estimateRatio(ledger, statuses)
    : sizeAdvice(ledger, statuses, id);
};

const advise = (ledger: InventionLedger, id: string) =>
  sizeAdvice(ledger, statusesOf(ledger), id);
type BuildableDecision = Extract<InventionDecision, { kind: "buildable" }>;

describe("estimateRatio", () => {
  it("is null below three complete buildable samples", () => {
    expect(
      run(
        ledgerOf(
          ...samples([
            [10, 20],
            [10, 20],
          ]),
        ),
      ),
    ).toBeNull();
    expect(run(ledgerOf())).toBeNull();
  });

  it("ignores buildable nodes that are not complete", () => {
    const pending = node("1.4", buildable(50));
    const ledger = ledgerOf(
      ...samples([
        [10, 20],
        [10, 20],
      ]),
      pending,
    );
    expect(run(ledger)).toBeNull();
  });

  it("divides total built loc by total estimated loc, to two decimals", () => {
    expect(
      run(
        ledgerOf(
          ...samples([
            [10, 20],
            [10, 15],
            [10, 10],
          ]),
        ),
      ),
    ).toBe(1.5);
    expect(
      run(
        ledgerOf(
          ...samples([
            [3, 4],
            [3, 4],
            [3, 4],
          ]),
        ),
      ),
    ).toBe(1.33);
  });
});

describe("estimateRatios", () => {
  const withFiles = (
    id: string,
    estimated: number,
    loc: number,
    path: string,
  ): InventionNode =>
    node(id, buildable(estimated), {
      ...built(loc),
      files: [{ path, sha256: "a".repeat(64), loc }],
    });
  const mixed = ledgerOf(
    withFiles("1.1", 10, 20, "src/a/x.ts"),
    withFiles("1.2", 10, 20, "src/a/y.ts"),
    withFiles("1.3", 10, 20, "src/a/z.ts"),
    withFiles("1.4", 10, 10, "src/b/p.py"),
    withFiles("1.5", 10, 10, "src/b/q.py"),
  );

  it("groups by extension and directory, needing three samples each", () => {
    expect(estimateRatios(mixed, statusesOf(mixed))).toEqual({
      overall: 1.6,
      by_language: { ts: 2 },
      by_area: { "src/a": 2 },
    });
  });

  it("is empty below three samples", () => {
    const small = ledgerOf(withFiles("1.1", 10, 20, "a.ts"));
    expect(estimateRatios(small, statusesOf(small))).toEqual({
      overall: null,
      by_language: {},
      by_area: {},
    });
  });

  it("agrees with estimateRatio overall and uses the largest file of a node", () => {
    const multi = node("1.1", buildable(10), {
      ...built(12),
      files: [
        { path: "s/small.go", sha256: "a".repeat(64), loc: 2 },
        { path: "t/big.ts", sha256: "b".repeat(64), loc: 10 },
      ],
    });
    const ledger = ledgerOf(
      multi,
      ...[2, 3].map((n) => withFiles(`1.${n}`, 10, 10, "t/o.ts")),
    );
    const ratios = estimateRatios(ledger, statusesOf(ledger));
    expect(ratios.overall).toBe(estimateRatio(ledger, statusesOf(ledger)));
    expect(ratios.by_language).toEqual({ ts: 1.07 });
    expect(ratios.by_area).toEqual({ t: 1.07 });
  });
});

describe("sizeAdvice", () => {
  const history: [number, number][] = [
    [10, 20],
    [10, 20],
    [10, 20],
  ];

  it("advises past 120 calibrated lines", () => {
    const ledger = ledgerOf(...samples(history), node("1.4", buildable(65)));
    expect(advise(ledger, "1.4")).toEqual([
      "Estimates here run ×2; this 65-line estimate predicts about 130 lines, likely to spill past the 120-line target.",
    ]);
  });

  it("is empty at exactly 120 calibrated lines", () => {
    const ledger = ledgerOf(...samples(history), node("1.4", buildable(60)));
    expect(advise(ledger, "1.4")).toEqual([]);
  });

  it("warns past 240 calibrated lines", () => {
    const ledger = ledgerOf(
      ...samples([
        [10, 30],
        [10, 30],
        [10, 30],
      ]),
      node("1.4", buildable(90)),
    );
    expect(advise(ledger, "1.4")).toEqual([
      "Estimates here run ×3; this 90-line estimate predicts about 270 lines, likely over the 240-line spill limit; split it.",
    ]);
  });

  it("uses the ratio matching the planned files, else overall", () => {
    const sample = (id: string, est: number, loc: number, path: string) =>
      node(id, buildable(est), {
        ...built(loc),
        files: [{ path, sha256: "a".repeat(64), loc }],
      });
    const planned = (files: string[]) =>
      node("1.9", { ...(buildable(65) as BuildableDecision), files });
    const make = (files: string[]) =>
      ledgerOf(
        ...[1, 2, 3].map((n) => sample(`1.${n}`, 10, 20, `src/a/f${n}.ts`)),
        ...[4, 5, 6].map((n) => sample(`1.${n}`, 10, 10, `src/b/f${n}.py`)),
        planned(files),
      );
    // overall 1.5 -> 98 lines, no advice; area src/a ratio 2 -> 130 lines
    expect(advise(make(["src/a/new.ts"]), "1.9")[0]).toContain("×2;");
    expect(advise(make(["src/b/new.py"]), "1.9")).toEqual([]);
    expect(advise(make(["other/new.go"]), "1.9")).toEqual([]);
    expect(advise(make(["lib/new.ts"]), "1.9")[0]).toContain("×2;");
  });

  it("is empty without a ratio", () => {
    expect(advise(ledgerOf(node("1.1", buildable(100))), "1.1")).toEqual([]);
  });

  it("is empty for complete, non-buildable or missing nodes", () => {
    const split = node("1.5", { kind: "split", glue: "g" });
    const ledger = ledgerOf(...samples(history), split);
    expect(advise(ledger, "1.1")).toEqual([]);
    expect(advise(ledger, "1.5")).toEqual([]);
    expect(advise(ledger, "1.9")).toEqual([]);
  });
});
