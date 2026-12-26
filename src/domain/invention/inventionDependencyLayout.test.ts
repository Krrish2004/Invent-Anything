import { describe, expect, it } from "vitest";
import { orderUnits } from "./inventionDependencyGraph.js";
import {
  dependencyProposal,
  oversizedNotes,
} from "./inventionDependencyLayout.js";
import type { OrderedUnits } from "./inventionDependencyGraph.js";
import {
  INVENTION_MAX_DEPENDENCIES,
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_LEAF_FILES,
  INVENTION_NODE_LOC_LIMIT,
} from "./inventionLedger.js";
import { depthOf } from "./inventionTreeShape.js";
import { applyProposal } from "./inventionProposalApply.js";
import { startInvention } from "./inventionUnderstanding.js";

const ordered = (
  entries: [string, number][],
  imports: Record<string, string[]> = {},
): OrderedUnits =>
  orderUnits(
    entries.map(([path, loc]) => ({ path, loc })),
    new Map(Object.entries(imports)),
  );
const leavesOf = (nodes: ReturnType<typeof dependencyProposal>) =>
  nodes.filter((n) => n.kind !== "split");
const norm = (s: string): string => s.trim().toLowerCase();

describe("dependencyProposal", () => {
  it("makes a small range a single buildable root", () => {
    const nodes = dependencyProposal(
      ordered([
        ["src/a.ts", 10],
        ["src/b.ts", 20],
      ]),
      "Whole",
    );
    expect(nodes).toEqual([
      {
        node_id: "1",
        title: "Whole",
        goal: "Rebuild src/a.ts, src/b.ts.",
        kind: "buildable",
        files: ["src/a.ts", "src/b.ts"],
        estimated_loc: 30,
        depends_on: [],
      },
    ]);
  });

  it("marks one unit over the limit undecided with a split goal", () => {
    const nodes = dependencyProposal(ordered([["big.ts", 500]]), "Whole");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      kind: "undecided",
      goal: "Split big.ts (500 lines)",
    });
  });

  it("splits in pre-order with positional ids, glue and titles", () => {
    const nodes = dependencyProposal(
      ordered([
        ["a/x.ts", 100],
        ["b/y.ts", 100],
        ["b/z.ts", 100],
      ]),
      "Whole",
    );
    expect(nodes.map((n) => n.node_id)).toEqual([
      "1",
      "1.1",
      "1.2",
      "1.2.1",
      "1.2.2",
    ]);
    expect(nodes[0]).toMatchObject({
      kind: "split",
      glue: "no glue; both children's tests together",
    });
    const kids = nodes.filter((n) => n.node_id.split(".").length === 2);
    expect(kids.map((k) => k.title)).toEqual(["x", "b"]);
    expect(nodes[3]?.title).toBe("y");
  });

  it("suffixes duplicate sibling titles", () => {
    const nodes = dependencyProposal(
      ordered([
        ["x/a.ts", 100],
        ["y/a.ts", 100],
      ]),
      "Whole",
    );
    expect(nodes.map((n) => n.title)).toEqual(["Whole", "a", "a (2)"]);
    const same = dependencyProposal(
      ordered([
        ["a.ts", 100],
        ["a.js", 100],
      ]),
      "Whole",
    );
    expect(same.map((n) => n.title)).toEqual(["Whole", "a", "a (2)"]);
  });
});

describe("dependencyProposal invariants", () => {
  it("keeps dependencies before dependents and left parts free of right imports", () => {
    const paths = Array.from(
      { length: 12 },
      (_, i) => `m/f${String(i).padStart(2, "0")}.ts`,
    );
    const imports: Record<string, string[]> = {};
    paths.forEach((p, i) => {
      imports[p] = [
        paths[(i * 7 + 3) % 12] as string,
        paths[(i * 5 + 1) % 12] as string,
      ];
    });
    const ord = ordered(
      paths.map((p, i) => [p, 40 + i]),
      imports,
    );
    const nodes = dependencyProposal(ord, "Whole");
    const leaves = leavesOf(nodes);
    const order = leaves.map((l) => l.node_id);
    for (const leaf of leaves)
      for (const dep of leaf.depends_on ?? []) {
        expect(order.indexOf(dep)).toBeGreaterThanOrEqual(0);
        expect(order.indexOf(dep)).toBeLessThan(order.indexOf(leaf.node_id));
      }
    const owner = new Map<string, string>();
    for (const leaf of leaves)
      for (const p of leaf.files ?? []) owner.set(p, leaf.node_id);
    for (const split of nodes.filter((n) => n.kind === "split")) {
      const left = (id: string) =>
        `${split.node_id}.1` === id || id.startsWith(`${split.node_id}.1.`);
      const right = (id: string) =>
        `${split.node_id}.2` === id || id.startsWith(`${split.node_id}.2.`);
      for (const leaf of leaves.filter((l) => left(l.node_id)))
        expect((leaf.depends_on ?? []).some(right)).toBe(false);
    }
    expect(
      leaves
        .filter((l) => l.kind === "buildable")
        .every((l) => (l.estimated_loc ?? 0) <= INVENTION_NODE_LOC_LIMIT),
    ).toBe(true);
    expect(new Set(leaves.flatMap((l) => l.files ?? []))).toEqual(
      new Set(paths),
    );
  });

  it("prefers a cut that crosses fewer imports", () => {
    const ord = ordered(
      [
        ["a.ts", 100],
        ["b.ts", 100],
        ["c.ts", 100],
        ["d.ts", 100],
      ],
      { "b.ts": ["a.ts"], "d.ts": ["c.ts"] },
    );
    const nodes = dependencyProposal(ord, "Whole");
    expect(nodes[1]?.files).toBeUndefined();
    expect(leavesOf(nodes).find((l) => l.node_id === "1.2.1")?.files).toEqual([
      "c.ts",
    ]);
  });

  it("honors a custom limit and has no duplicate sibling titles", () => {
    const nodes = dependencyProposal(
      ordered([
        ["a.ts", 30],
        ["b.ts", 30],
      ]),
      "Whole",
      40,
    );
    expect(nodes.map((n) => n.kind)).toEqual([
      "split",
      "buildable",
      "buildable",
    ]);
    for (const n of nodes) {
      const kids = nodes.filter(
        (k) =>
          k.node_id.startsWith(`${n.node_id}.`) &&
          k.node_id.split(".").length === n.node_id.split(".").length + 1,
      );
      const titles = [n.title, ...kids.map((k) => k.title)].map(norm);
      expect(new Set(titles).size).toBe(titles.length);
    }
  });

  it("applies through the existing proposal apply unchanged", () => {
    const nodes = dependencyProposal(
      ordered(
        [
          ["a.ts", 100],
          ["b.ts", 100],
        ],
        { "b.ts": ["a.ts"] },
      ),
      "Whole",
    );
    const ledger = startInvention("demo", "Rebuild it");
    expect(applyProposal(ledger, nodes, "src").ok).toBe(true);
  });
});

describe("dependencyProposal at scale and at its limits", () => {
  it("stays shallow when every file imports all earlier files", () => {
    // Cutting off the last file crosses the fewest edges here, which once
    // peeled one file per level into a chain deeper than the depth cap.
    const names = Array.from({ length: 60 }, (_, i) => `src/f${i}.ts`);
    const imports = Object.fromEntries(
      names.map((name, i) => [name, names.slice(0, i)]),
    );
    const nodes = dependencyProposal(
      ordered(
        names.map((name) => [name, 100]),
        imports,
      ),
      "Whole",
    );
    const depth = Math.max(...nodes.map((n) => depthOf(n.node_id)));
    expect(depth).toBeLessThanOrEqual(16);
    expect(leavesOf(nodes)).toHaveLength(60);
    expect(leavesOf(nodes).every((n) => n.kind === "buildable")).toBe(true);
  });

  it("cuts at the median when the depth budget runs short", () => {
    const names = Array.from({ length: 300 }, (_, i) => `src/g${i}.ts`);
    const imports = Object.fromEntries(
      names.map((name, i) => [name, names.slice(Math.max(0, i - 3), i)]),
    );
    const nodes = dependencyProposal(
      ordered(
        names.map((name, i) => [name, i === 299 ? 5000 : 100]),
        imports,
      ),
      "Whole",
    );
    expect(
      Math.max(...nodes.map((n) => depthOf(n.node_id))),
    ).toBeLessThanOrEqual(INVENTION_MAX_DEPTH);
    expect(leavesOf(nodes).every((n) => (n.files ?? []).length === 1)).toBe(
      true,
    );
  });

  it("lets one file spill to twice the limit with the limit as its estimate", () => {
    const [spilled] = dependencyProposal(
      ordered([["src/big.ts", 2 * INVENTION_NODE_LOC_LIMIT]]),
      "Whole",
    );
    expect(spilled).toMatchObject({
      kind: "buildable",
      estimated_loc: INVENTION_NODE_LOC_LIMIT,
    });
    const [over] = dependencyProposal(
      ordered([["src/big.ts", 2 * INVENTION_NODE_LOC_LIMIT + 1]]),
      "Whole",
    );
    expect(over).toMatchObject({ kind: "undecided" });
  });

  it("names only as many paths in a goal as fit", () => {
    const names = Array.from(
      { length: 60 },
      (_, i) => `src/${"deeply/nested/".repeat(5)}file-${i}.ts`,
    );
    const [root] = dependencyProposal(
      ordered(names.map((name) => [name, 1])),
      "Whole",
    );
    expect(root?.goal.length).toBeLessThanOrEqual(4000);
    expect(root?.goal).toMatch(/ and \d+ more\.$/u);
    expect(root?.files).toHaveLength(60);
  });

  it("notes each unit over twice the limit and nothing else", () => {
    const nodes = dependencyProposal(
      ordered([
        ["src/small.ts", 50],
        ["src/huge.ts", 2 * INVENTION_NODE_LOC_LIMIT + 1],
      ]),
      "Whole",
    );
    const notes = oversizedNotes(nodes);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(
      `src/huge.ts has ${2 * INVENTION_NODE_LOC_LIMIT + 1} lines`,
    );
    expect(
      oversizedNotes(dependencyProposal({ units: [], edges: [] }, "W")),
    ).toEqual([]);
  });

  it("leaves a file with too many dependencies undecided, with a note", () => {
    const count = INVENTION_MAX_DEPENDENCIES + 1;
    // Every other file is imported, so no whole subtree is covered and
    // compression cannot shorten the list.
    const pad = (i: number): string => `src/b${String(i).padStart(3, "0")}.ts`;
    const bases = Array.from({ length: 2 * count }, (_, i) => pad(i));
    const imported = bases.filter((_, i) => i % 2 === 0);
    const nodes = dependencyProposal(
      ordered(
        [...bases.map((b): [string, number] => [b, 100]), ["src/root.ts", 100]],
        { "src/root.ts": imported },
      ),
      "Whole",
    );
    const root = nodes.find((n) => n.files?.includes("src/root.ts"));
    expect(root).toMatchObject({ kind: "undecided" });
    expect(root?.depends_on).toHaveLength(count);
    expect(oversizedNotes(nodes)).toEqual([
      expect.stringContaining(`depends on ${count} nodes`),
    ]);
    expect(leavesOf(nodes).filter((n) => n.kind === "buildable")).toHaveLength(
      2 * count,
    );
  });

  it("splits a group of more files than a leaf may name", () => {
    const names = Array.from(
      { length: INVENTION_MAX_LEAF_FILES + 1 },
      (_, i) => `src/t${i}.ts`,
    );
    const nodes = dependencyProposal(
      ordered(names.map((name) => [name, 1])),
      "Whole",
    );
    expect(nodes[0]?.kind).toBe("split");
    for (const leaf of leavesOf(nodes))
      expect(leaf.files?.length).toBeLessThanOrEqual(INVENTION_MAX_LEAF_FILES);
    expect(leavesOf(nodes).flatMap((n) => n.files ?? [])).toHaveLength(
      names.length,
    );
  });

  it("returns one undecided root for no units", () => {
    const nodes = dependencyProposal({ units: [], edges: [] }, "Whole");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.kind).toBe("undecided");
  });
});

const note = (files: string[]): string =>
  oversizedNotes([
    {
      node_id: "1",
      title: "T",
      goal: "g",
      kind: "undecided",
      files,
      estimated_loc: 999,
      depends_on: [],
    },
  ])[0] as string;
// Every path is `len` characters, so each costs len + 2 against the 3800 budget.
const sized = (count: number, len: number): string[] =>
  Array.from({ length: count }, (_, i) =>
    `p${String(i).padStart(3, "0")}`.padEnd(len, "x"),
  );

describe("goal path list budget", () => {
  it("shows every path that lands exactly on 3800 characters", () => {
    const files = sized(38, 98);
    expect(note(files).startsWith(`1 ${files.join(", ")} has `)).toBe(true);
  });

  it("cuts the path that would reach 3801 and counts it as more", () => {
    const files = [...sized(37, 98), "q".repeat(99)];
    expect(
      note(files).startsWith(
        `1 ${files.slice(0, 37).join(", ")} and 1 more has `,
      ),
    ).toBe(true);
  });

  it("charges two characters per path, not three", () => {
    const files = sized(39, 98);
    expect(
      note(files).startsWith(`1 ${files.slice(0, 38).join(", ")} and 1 more `),
    ).toBe(true);
  });
});

describe("split titles from the common directory", () => {
  const titles = (entries: string[], limit = 250): string[] =>
    dependencyProposal(
      ordered(entries.map((e): [string, number] => [e, 100])),
      "Whole",
      limit,
    )
      .filter((n) => n.node_id.split(".").length === 2)
      .map((n) => n.title);

  it("names a child after the directory all its files share", () => {
    expect(
      titles(["src/a/x.ts", "src/a/y.ts", "src/b/p.ts", "src/b/q.ts"]),
    ).toEqual(["src/a", "src/b"]);
  });

  it("stops at the first directory where the files differ", () => {
    expect(
      titles(["src/a/x.ts", "src/b/y.ts", "tst/c/z.ts", "tst/d/w.ts"]),
    ).toEqual(["src", "tst"]);
    expect(
      titles(["src/a/b/x.ts", "src/a/y.ts", "lib/p/q.ts", "lib/p/r/s.ts"]),
    ).toEqual(["lib/p", "src/a"]);
  });

  it("falls back to the proposal name when the files share no directory", () => {
    expect(titles(["a/x.ts", "b/y.ts", "c/z.ts", "d/w.ts"])).toEqual([
      "Whole (2)",
      "Whole (3)",
    ]);
  });
});

describe("cut choice by crossing edges", () => {
  it("cuts where the fewest imports cross among balanced cuts", () => {
    const names = ["a", "b", "c", "d", "e", "f"].map((n) => `${n}.ts`);
    // Cuts after b, c, d are in the band; after c crosses none, the others cross.
    const nodes = dependencyProposal(
      ordered(
        names.map((n): [string, number] => [n, 100]),
        {
          "b.ts": ["a.ts"],
          "c.ts": ["b.ts"],
          "e.ts": ["d.ts"],
          "f.ts": ["e.ts"],
        },
      ),
      "Whole",
      350,
    );
    const left = nodes.find((n) => n.node_id === "1.1");
    const right = nodes.find((n) => n.node_id === "1.2");
    expect(left?.files).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect(right?.files).toEqual(["d.ts", "e.ts", "f.ts"]);
  });
});
