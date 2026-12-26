import { describe, expect, it } from "vitest";
import {
  builderOf,
  deepest,
  file,
  glued,
  ledgerOf,
  newFiles,
  newPaths,
  place,
  placed,
  planned,
  replay,
  sharing,
  split,
  spots,
  tree,
} from "./inventionPlacement.fixture.js";
import { depthOf, precedesInPostOrder } from "./inventionTreeShape.js";

// Many new files at one anchor (defect M4): the first three leaves of a group chain as before,
// the later ones join a balanced tree behind the group.

describe("placeFiles past the chain limit", () => {
  it("places the fourth file of one dependency after the whole chain", () => {
    // a.ts is at 1.1.1. Files one to three chain as before: each goes after the leaf of a.ts
    // (1.1.1, then 1.1.1.1, then 1.1.1.1.1) and moves that leaf one level down. The fourth goes
    // after the group's root 1.1.1, the block anchor of one element: the chain moves to
    // 1.1.1.1, the new leaf is 1.1.1.2 and a.ts ends at 1.1.1.1.1.1.1.
    const { placements } = placed(newFiles(4), sharing(4, "src/a.ts"));
    expect(spots(placements)).toEqual([
      ["1.1.1", "after", "1.1.1.1.2"],
      ["1.1.1.1", "after", "1.1.1.1.1.2"],
      ["1.1.1.1.1", "after", "1.1.1.1.1.1.2"],
      ["1.1.1", "after", "1.1.1.2"],
    ]);
    for (const placement of placements)
      expect(placement.depends_on).toEqual(["1.1.1.1.1.1.1"]);
  });

  it("places the fifth file after the root again", () => {
    // The group holds two elements now, the chain and the fourth leaf, and their block anchor
    // is the root 1.1.1 once more: the chain moves to 1.1.1.1.1, the fourth leaf to 1.1.1.1.2
    // and a.ts to 1.1.1.1.1.1.1.1. A sixth file would go after the fifth leaf, 1.1.1.2.
    const imports = sharing(5, "src/a.ts");
    const { placements, ledger } = placed(newFiles(5), imports);
    expect(spots(placements)).toEqual([
      ["1.1.1", "after", "1.1.1.1.1.2"],
      ["1.1.1.1", "after", "1.1.1.1.1.1.2"],
      ["1.1.1.1.1", "after", "1.1.1.1.1.1.1.2"],
      ["1.1.1", "after", "1.1.1.1.2"],
      ["1.1.1", "after", "1.1.1.2"],
    ]);
    for (const placement of placements)
      expect(placement.depends_on).toEqual(["1.1.1.1.1.1.1.1"]);
    expect(builderOf(ledger, "src/a.ts")).toBe("1.1.1.1.1.1.1.1");
    expect(replay(placements, tree())).toEqual(ledger);
  });

  it("makes the importers behind a balanced leaf depend on it", () => {
    // n04 is the fourth file after a.ts, so its leaf goes behind the group, at 1.1.1.2. b.ts
    // (1.1.2) and c.ts (1.2) import it: neither lies inside the group's root 1.1.1, so the spot
    // is balanced, both come after the leaf and both must depend on it, in the order of the map.
    const imports = {
      ...sharing(4, "src/a.ts"),
      "src/c.ts": ["src/n04.ts"],
      "src/b.ts": ["src/n04.ts"],
    };
    const { placements, dependencies } = placed(newFiles(4), imports);
    expect(spots(placements).at(-1)).toEqual(["1.1.1", "after", "1.1.1.2"]);
    expect(dependencies).toEqual([
      { node_id: "1.2", on: "1.1.1.2" },
      { node_id: "1.1.2", on: "1.1.1.2" },
    ]);
  });

  it("keeps 40 files of one dependency within ten levels below it", () => {
    const result = placed(newFiles(40), sharing(40, "src/a.ts"));
    const { placements, ledger } = result;
    const owner = builderOf(ledger, "src/a.ts");
    expect(placements).toHaveLength(40);
    expect(result.dependencies).toEqual([]);
    // Before, every file moved a.ts one level down and the 23rd passed the depth limit.
    expect(deepest(ledger)).toBeLessThanOrEqual(depthOf("1.1.1") + 10);
    for (const placement of placements) {
      expect(placement.depends_on).toEqual([owner]);
      expect(precedesInPostOrder(owner, placement.leafId)).toBe(true);
      expect(ledger.nodes[placement.leafId]?.title).toBe(placement.title);
    }
    expect(replay(placements, tree())).toEqual(ledger);
  });

  it("balances 12 files that import nothing behind the last leaf", () => {
    // The last leaf is c.ts at 1.2. Three files chain to the right: after 1.2, then after each
    // new leaf. From the fourth on the anchor is the block anchor of 1, 2, ... 9 elements, the
    // first element being that chain: 1.2, 1.2, 1.2.2, 1.2, 1.2.2, 1.2.2, 1.2.2.2, 1.2, 1.2.2.
    // Before, the twelfth leaf sat twelve levels below 1.2; now the deepest sits seven below.
    const { placements, dependencies } = placed(newFiles(12), {});
    expect(spots(placements)).toEqual([
      ["1.2", "after", "1.2.1.1.1.1.2.1"],
      ["1.2.2", "after", "1.2.1.1.1.1.2.2.1"],
      ["1.2.2.2", "after", "1.2.1.1.1.1.2.2.2"],
      ["1.2", "after", "1.2.1.1.1.2"],
      ["1.2", "after", "1.2.1.1.2.1"],
      ["1.2.2", "after", "1.2.1.1.2.2"],
      ["1.2", "after", "1.2.1.2.1.1"],
      ["1.2.2", "after", "1.2.1.2.1.2"],
      ["1.2.2", "after", "1.2.1.2.2.1"],
      ["1.2.2.2", "after", "1.2.1.2.2.2"],
      ["1.2", "after", "1.2.2.1"],
      ["1.2.2", "after", "1.2.2.2"],
    ]);
    expect(dependencies).toEqual([]);
    for (const placement of placements)
      expect(placement.depends_on).toEqual([]);
  });
});

describe("placeFiles groups", () => {
  it("keeps the old spot for a file that a node inside the group imports", () => {
    // Three files import the glue of 1.1, so the group at 1.1 is full: the glue split sits at
    // 1.1.1.1.1 and a.ts at 1.1.1.1.1.1. h.ts imports a.ts and the glue imports h.ts. Behind
    // the group the glue could not depend on it, so h.ts stays right after a.ts.
    const paths = ["src/g1.ts", "src/g2.ts", "src/g3.ts", "src/h.ts"];
    const files = paths.map((path) => file(path));
    const imports = {
      "src/g1.ts": ["src/glue.ts"],
      "src/g2.ts": ["src/glue.ts"],
      "src/g3.ts": ["src/glue.ts"],
      "src/h.ts": ["src/a.ts"],
    };
    const glueImports = { ...imports, "src/glue.ts": ["src/h.ts"] };
    const held = placed(files, glueImports, glued());
    expect(spots(held.placements).at(-1)).toEqual([
      "1.1.1.1.1.1",
      "after",
      "1.1.1.1.1.1.2",
    ]);
    expect(held.dependencies).toEqual([]);
    // With no importer inside, the same file joins the balanced group behind 1.1.
    const free = placed(files, imports, glued());
    expect(spots(free.placements).at(-1)).toEqual(["1.1", "after", "1.1.2"]);
  });

  it("follows a group that an insert above its root moved", () => {
    // Files one to three chain at a.ts (root 1.1.1). The fourth imports the glue of 1.1 and goes
    // after 1.1, which moves the group's root to 1.1.1.1. The fifth imports a.ts again and goes
    // after that root: of the two groups that hold a.ts now, the innermost counts.
    const imports = {
      ...sharing(5, "src/a.ts"),
      "src/n04.ts": ["src/glue.ts"],
    };
    const { placements } = placed(newFiles(5), imports, glued());
    expect(spots(placements)).toEqual([
      ["1.1.1", "after", "1.1.1.1.1.2"],
      ["1.1.1.1", "after", "1.1.1.1.1.1.2"],
      ["1.1.1.1.1", "after", "1.1.1.1.1.1.1.2"],
      ["1.1", "after", "1.1.2"],
      ["1.1.1.1", "after", "1.1.1.1.2"],
    ]);
    expect(placements[3]?.depends_on).toEqual(["1.1.1"]);
    expect(placements[4]?.depends_on).toEqual(["1.1.1.1.1.1.1.1"]);
  });

  it("still chains files placed before one importer", () => {
    // Only the side `after` is balanced: each of these goes right before c.ts.
    const result = placed(newFiles(5), { "src/c.ts": newPaths(5) });
    const sides = result.placements.map(({ anchor, side }) => [anchor, side]);
    expect(sides).toEqual([
      ["1.2", "before"],
      ["1.2.2", "before"],
      ["1.2.2.2", "before"],
      ["1.2.2.2.2", "before"],
      ["1.2.2.2.2.2", "before"],
    ]);
    expect(result.dependencies).toHaveLength(5);
  });

  it("falls back to the plain spot when the balanced one would pass the depth limit", () => {
    // The last leaf sits at depth 20 under a spine of splits. Three files chain to depth 23 and
    // the fourth moves the chain to 24. The block anchor of the fifth is the root again, which
    // the depth limit refuses, so it goes after the last leaf as before; so do six and seven.
    const last = `1${".2".repeat(20)}`;
    const spine = Array.from({ length: 20 }, (_, level) => {
      const id = `1${".2".repeat(level)}`;
      return [split(id), planned(`${id}.1`, `src/s${level}.ts`)];
    });
    const deep = ledgerOf([...spine.flat(), planned(last, "src/last.ts")]);
    const { placements, ledger } = placed(newFiles(7), {}, deep);
    expect(placements.map(({ anchor }) => anchor)).toEqual([
      last,
      `${last}.2`,
      `${last}.2.2`,
      last,
      `${last}.2`,
      `${last}.2.2`,
      `${last}.2.2.2`,
    ]);
    expect(deepest(ledger)).toBe(24);
    const eighth = place(newFiles(8), {}, deep);
    if (eighth.ok) throw new Error("expected a refusal");
    expect(eighth.error.rule).toBe("depth_limit");
  });
});
