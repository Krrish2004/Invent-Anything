import { describe, expect, it } from "vitest";
import { compressDependencies } from "./inventionDependencyCompression.js";
import { orderUnits } from "./inventionDependencyGraph.js";
import {
  dependencyProposal,
  oversizedNotes,
} from "./inventionDependencyLayout.js";
import { INVENTION_MAX_DEPENDENCIES } from "./inventionLedger.js";
import { applyProposal } from "./inventionProposalApply.js";
import { precedesInPostOrder } from "./inventionTreeShape.js";
import { startInvention } from "./inventionUnderstanding.js";

const name = (i: number): string => `src/f${String(i).padStart(3, "0")}.ts`;
const MAIN = "src/zmain.ts";

/** `count` files of one leaf each, plus a composition root importing those picked. */
const proposal = (count: number, pick: (i: number) => boolean) => {
  const files = [
    ...Array.from({ length: count }, (_, i) => ({ path: name(i), loc: 100 })),
    { path: MAIN, loc: 100 },
  ];
  const imports = new Map([
    [
      MAIN,
      Array.from({ length: count }, (_, i) => i)
        .filter(pick)
        .map(name),
    ],
  ]);
  return dependencyProposal(orderUnits(files, imports), "Whole");
};
const mainLeaf = (nodes: ReturnType<typeof proposal>) =>
  nodes.find((n) => n.file === MAIN);

describe("dependency compression in the layout", () => {
  it("makes a composition root importing 100 files buildable", () => {
    const nodes = proposal(100, () => true);
    const main = mainLeaf(nodes);
    const deps = main?.depends_on ?? [];
    expect(main?.kind).toBe("buildable");
    expect(deps.length).toBeLessThanOrEqual(INVENTION_MAX_DEPENDENCIES);
    const splits = new Set(
      nodes.filter((n) => n.kind === "split").map((n) => n.node_id),
    );
    expect(deps.some((id) => splits.has(id))).toBe(true);
    expect(new Set(deps).size).toBe(deps.length);
    for (const id of deps)
      expect(precedesInPostOrder(id, main?.node_id ?? "")).toBe(true);
    expect(oversizedNotes(nodes)).toEqual([]);
  });

  it("still applies through the existing proposal apply", () => {
    const nodes = proposal(100, () => true);
    const applied = applyProposal(
      startInvention("demo", "Rebuild"),
      nodes,
      "src",
    );
    expect(applied.ok).toBe(true);
  });

  it("leaves a set with no whole subtree undecided, with the full count", () => {
    const nodes = proposal(200, (i) => i % 2 === 0);
    const main = mainLeaf(nodes);
    expect(main?.kind).toBe("undecided");
    expect(main?.depends_on).toHaveLength(100);
    expect(oversizedNotes(nodes).join("\n")).toContain(
      "depends on 100 nodes, over the 64-node limit",
    );
  });

  it("never compresses a list within the cap", () => {
    const nodes = proposal(100, (i) => i < INVENTION_MAX_DEPENDENCIES);
    const main = mainLeaf(nodes);
    const leafIds = nodes
      .filter((n) => n.file !== undefined)
      .map((n) => n.node_id);
    expect(main?.kind).toBe("buildable");
    expect(main?.depends_on).toHaveLength(INVENTION_MAX_DEPENDENCIES);
    for (const id of main?.depends_on ?? []) expect(leafIds).toContain(id);
  });
});

describe("compressDependencies", () => {
  const tree = ["1", "1.1", "1.2", "1.2.1", "1.2.2", "1.3"].map((id) => ({
    node_id: id,
    title: id,
    goal: id,
    kind: ["1", "1.2"].includes(id)
      ? ("split" as const)
      : ("buildable" as const),
  }));
  // Shape: 1 -> (1.1, 1.2); 1.2 -> (1.2.1, 1.2.2). Node 1.3 is not a child of 1.
  it("replaces a covered subtree where its first leaf was", () => {
    expect(compressDependencies("9", ["1.2.2", "1.1", "1.2.1"], tree)).toEqual([
      "1",
    ]);
    expect(compressDependencies("1.1", ["1.2.2", "1.2.1"], tree)).toEqual([
      "1.2",
    ]);
    expect(compressDependencies("9", ["1.1", "1.2.2"], tree)).toEqual([
      "1.1",
      "1.2.2",
    ]);
  });

  it("never names a subtree that contains the dependent", () => {
    expect(compressDependencies("1.2.2", ["1.2.1"], tree)).toEqual(["1.2.1"]);
  });
});
