import { describe, expect, it } from "vitest";
import { insertedId, insertLeaf } from "./inventionInsert.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import {
  CHAIN_LIMIT,
  groupedSpot,
  groupsAfter,
} from "./inventionPlacementGroups.js";
import type { PlacementGroup } from "./inventionPlacementGroups.js";
import { depthOf } from "./inventionTreeShape.js";

// One group over many real inserts: every block anchor must be a node of the tree, and the depth
// must grow with the logarithm of the count.

const leaf = (id: string): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: "g",
  knowledge: null,
  decision: null,
  build: null,
});
// 1 splits into the leaves 1.1 and 1.2.
const start = (): InventionLedger => {
  const root: InventionNode = {
    ...leaf("1"),
    decision: { kind: "split", glue: "g" },
  };
  const nodes = [root, leaf("1.1"), leaf("1.2")];
  return {
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 1,
    nodes: Object.fromEntries(nodes.map((node) => [node.node_id, node])),
  };
};
// Inserts `count` leaves. Each spot is after the node that started at `from` (a dependency every
// leaf shares) or, with `follow`, after the leaf of the insert before (a file with no imports
// goes after the last leaf).
const grow = (count: number, from: string, follow: boolean) => {
  let ledger = start();
  let groups: PlacementGroup[] = [];
  let anchor = from;
  for (let index = 0; index < count; index += 1) {
    const spot = { anchor, side: "after" as const, importers: [] };
    const used = groupedSpot(groups, spot);
    const inserted = insertLeaf(ledger, used.anchor, used.side, {
      title: `N${index}`,
      goal: "g",
    });
    if (!inserted.ok) throw new Error(inserted.error.message);
    groups = groupsAfter(groups, spot, used);
    ledger = inserted.value.ledger;
    anchor = follow
      ? inserted.value.leafId
      : insertedId(used.anchor, used.side, anchor);
  }
  const deepest = Math.max(...Object.keys(ledger.nodes).map(depthOf));
  return { ledger, groups, anchor, deepest };
};

describe("a group across many inserts", () => {
  it("moves a dependency that 40 leaves share nine levels down", () => {
    const grown = grow(40, "1.1", false);
    expect(grown.groups).toEqual([
      { root: "1.1", chained: CHAIN_LIMIT, grouped: 37 },
    ]);
    // Three chained inserts, then one level each time the group held 1, 2, 4, 8, 16 or 32 elements.
    expect(grown.anchor).toBe(`1.1${".1".repeat(9)}`);
    expect(grown.deepest).toBe(10);
    expect(inventionLedgerProblems(grown.ledger)).toEqual([]);
  });

  it("stays logarithmic when each of 100 leaves follows the last one", () => {
    const grown = grow(100, "1.2", true);
    expect(grown.groups).toEqual([
      { root: "1.2", chained: CHAIN_LIMIT, grouped: 97 },
    ]);
    // The chain ends three levels below the root; 1, 2, 4, 8, 16, 32 and 64 elements moved it down.
    expect(grown.deepest).toBe(1 + CHAIN_LIMIT + 7);
    expect(Object.keys(grown.ledger.nodes)).toHaveLength(3 + 2 * 100);
    expect(inventionLedgerProblems(grown.ledger)).toEqual([]);
  });
});
