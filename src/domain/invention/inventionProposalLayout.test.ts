import { describe, expect, it } from "vitest";
import { INVENTION_MAX_DEPTH, INVENTION_MAX_NODES } from "./inventionLedger.js";
import { layoutProposal } from "./inventionProposalLayout.js";
import { inventionProposedNodeSchema } from "./inventionResults.js";
import { groupSourceEntries } from "./inventionSourceTrie.js";

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");
const layout = (entries: { path: string; loc: number }[], title = "Whole") =>
  layoutProposal(groupSourceEntries(entries), title);
const parentOf = (id: string): string => id.slice(0, id.lastIndexOf("."));

const expectTitleRule = (nodes: ReturnType<typeof layout>): void => {
  for (const node of nodes) {
    const kids = nodes.filter(
      (n) => n.node_id !== "1" && parentOf(n.node_id) === node.node_id,
    );
    const titles = [node.title, ...kids.map((k) => k.title)].map(norm);
    expect(new Set(titles).size).toBe(titles.length);
  }
};

describe("layoutProposal", () => {
  it("makes a lone small file a buildable root", () => {
    const nodes = layout([{ path: "a.ts", loc: 10 }]);
    expect(nodes).toEqual([
      {
        node_id: "1",
        title: "Whole",
        goal: "Rebuild a.ts with the behavior observed in the source.",
        kind: "buildable",
        file: "a.ts",
        estimated_loc: 10,
      },
    ]);
  });

  it("splits two files in pre-order with path ids and glue", () => {
    const nodes = layout([
      { path: "a.ts", loc: 10 },
      { path: "b.ts", loc: 20 },
    ]);
    expect(nodes.map((n) => [n.node_id, n.kind])).toEqual([
      ["1", "split"],
      ["1.1", "buildable"],
      ["1.2", "buildable"],
    ]);
    expect(nodes[0]).toMatchObject({
      goal: "Rebuild ..",
      glue: "Joins a.ts and b.ts.",
    });
  });

  it("balances halves by loc, keeping order", () => {
    const nodes = layout([
      { path: "a.ts", loc: 100 },
      { path: "b.ts", loc: 10 },
      { path: "c.ts", loc: 10 },
      { path: "d.ts", loc: 10 },
    ]);
    expect(nodes.find((n) => n.node_id === "1.1")).toMatchObject({
      file: "a.ts",
    });
    expect(nodes.find((n) => n.node_id === "1.2")).toMatchObject({
      kind: "split",
      title: "Whole (part 2)",
    });
    expect(nodes.map((n) => n.file).filter(Boolean)).toEqual([
      "a.ts",
      "b.ts",
      "c.ts",
      "d.ts",
    ]);
  });

  it("titles synthetic halves with part numbers", () => {
    const nodes = layout([
      { path: "src/a.ts", loc: 5 },
      { path: "src/b.ts", loc: 5 },
      { path: "src/c.ts", loc: 5 },
      { path: "z.ts", loc: 1 },
    ]);
    const src = nodes.find((n) => n.title === "src");
    expect(src).toBeDefined();
    expect(nodes.some((n) => n.title === "src (part 2)")).toBe(true);
  });

  it("marks an oversized file undecided", () => {
    const nodes = layout([{ path: "big.ts", loc: 121 }]);
    expect(nodes[0]).toMatchObject({
      kind: "undecided",
      file: "big.ts",
      estimated_loc: 121,
    });
  });

  it("keeps a 120-line file buildable", () => {
    expect(layout([{ path: "a.ts", loc: 120 }])[0]?.kind).toBe("buildable");
  });

  it("descends single-member chains", () => {
    const nodes = layout([{ path: "a/b/c.ts", loc: 3 }]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ title: "Whole", file: "a/b/c.ts" });
  });

  it("yields an undecided root for an empty tree", () => {
    const nodes = layout([]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.kind).toBe("undecided");
    expect(inventionProposedNodeSchema.safeParse(nodes[0]).success).toBe(true);
  });

  it("clamps an empty file's estimate to one line", () => {
    expect(layout([{ path: "e.ts", loc: 0 }])[0]).toMatchObject({
      kind: "buildable",
      estimated_loc: 1,
    });
  });
});

describe("layoutProposal limits and titles", () => {
  it("keeps sibling and parent titles distinct after normalisation", () => {
    const nodes = layout(
      [
        { path: "a/x.ts", loc: 1 },
        { path: "b/x.ts", loc: 1 },
        { path: "A", loc: 1 },
        { path: "a ", loc: 1 },
      ],
      "Root",
    );
    expectTitleRule(nodes);
    const same = layout(
      [
        { path: "x/a.ts", loc: 1 },
        { path: "y/a.ts", loc: 1 },
      ],
      "x/a.ts",
    );
    expectTitleRule(same);
  });

  it("makes a child that equals its parent title unique", () => {
    const nodes = layout(
      [
        { path: "a.ts", loc: 1 },
        { path: "b.ts", loc: 1 },
      ],
      "A.ts",
    );
    expect(nodes.map((n) => n.title)).toEqual(["A.ts", "a.ts (2)", "b.ts"]);
  });

  it("makes equal sibling names unique with a counter suffix", () => {
    const nodes = layout([
      { path: "p/q/a.ts", loc: 1 },
      { path: "p/q/b.ts", loc: 1 },
      { path: "r.ts", loc: 1 },
      { path: "r/a.ts", loc: 1 },
    ]);
    expectTitleRule(nodes);
  });

  it("parses every node with the proposed-node schema", () => {
    const entries = Array.from({ length: 37 }, (_, i) => ({
      path: `d${i % 5}/f${i}.ts`,
      loc: (i * 7) % 200,
    }));
    for (const node of layout(entries)) {
      expect(inventionProposedNodeSchema.safeParse(node).success).toBe(true);
    }
  });

  it("never exceeds the depth or node limits", () => {
    const entries = Array.from({ length: 6000 }, (_, i) => ({
      path: `f${i}.ts`,
      loc: 1 + (i % 50) * (i % 7),
    }));
    const nodes = layout(entries);
    expect(nodes.length).toBeLessThanOrEqual(INVENTION_MAX_NODES);
    const depth = Math.max(
      ...nodes.map((n) => n.node_id.split(".").length - 1),
    );
    expect(depth).toBeLessThanOrEqual(INVENTION_MAX_DEPTH);
    expect(nodes.some((n) => n.kind === "undecided")).toBe(true);
    expectTitleRule(nodes);
  });

  it("is undecided where a lopsided tree hits the depth limit", () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({
      path: `f${String(i).padStart(2, "0")}.ts`,
      loc: 2 ** Math.max(0, 30 - i),
    }));
    const nodes = layout(entries);
    const depth = Math.max(
      ...nodes.map((n) => n.node_id.split(".").length - 1),
    );
    expect(depth).toBe(INVENTION_MAX_DEPTH);
    const deepest = nodes.filter(
      (n) => n.node_id.split(".").length - 1 === INVENTION_MAX_DEPTH,
    );
    expect(deepest.some((n) => n.kind === "undecided")).toBe(true);
  });
});
