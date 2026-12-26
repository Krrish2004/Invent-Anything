import { describe, expect, it } from "vitest";
import {
  blockAnchor,
  CHAIN_LIMIT,
  groupedSpot,
  groupsAfter,
} from "./inventionPlacementGroups.js";
import type { PlacementGroup } from "./inventionPlacementGroups.js";

// A group that grows over many real inserts is in inventionPlacementGroupsGrowth.test.ts.

const after = (anchor: string, importers: string[] = []) => ({
  anchor,
  side: "after" as const,
  importers,
});
const before = (anchor: string, importers: string[] = []) => ({
  anchor,
  side: "before" as const,
  importers,
});
const group = (root: string, chained: number, grouped = 0): PlacementGroup => ({
  root,
  chained,
  grouped,
});
const at = (anchor: string) => ({ anchor, side: "after" as const });

describe("blockAnchor", () => {
  const TABLE: readonly (readonly [number, string])[] = [
    [1, "1.2"],
    [2, "1.2"],
    [3, "1.2.2"],
    [4, "1.2"],
    [5, "1.2.2"],
    [6, "1.2.2"],
    [7, "1.2.2.2"],
    [8, "1.2"],
    [15, "1.2.2.2.2"],
    [16, "1.2"],
    [38, "1.2.2.2"],
  ];

  it("adds one .2 for every one bit of the count but the first", () => {
    for (const [elements, anchor] of TABLE)
      expect(blockAnchor("1.2", elements), `${elements}`).toBe(anchor);
  });

  it("keeps the old placement for three inserts", () => {
    expect(CHAIN_LIMIT).toBe(3);
  });
});

describe("groupedSpot", () => {
  it("keeps a spot outside every group", () => {
    expect(groupedSpot([], after("1.2"))).toEqual(at("1.2"));
    // A group holds only its own subtree.
    const groups = [group("1.1", 5, 2)];
    expect(groupedSpot(groups, after("1.2"))).toEqual(at("1.2"));
    expect(groupedSpot(groups, after("1.2.1"))).toEqual(at("1.2.1"));
  });

  it("keeps a spot in a group still under the limit", () => {
    const groups = [group("1.2", CHAIN_LIMIT - 1)];
    expect(groupedSpot(groups, after("1.2.1.1"))).toEqual(at("1.2.1.1"));
  });

  it("moves a spot to the block anchor once the chain is full", () => {
    const full = [group("1.2", CHAIN_LIMIT)];
    expect(groupedSpot(full, after("1.2.1.1.1"))).toEqual(at("1.2"));
    const three = [group("1.2", 3, 2)];
    expect(groupedSpot(three, after("1.2.1.1.1.1"))).toEqual(at("1.2.2"));
    const seven = [group("1.2", 4, 6)];
    expect(groupedSpot(seven, after("1.2.2.2"))).toEqual(at("1.2.2.2"));
  });

  it("keeps the spot when a node that imports the file lies inside the group", () => {
    const groups = [group("1.2", 3, 1)];
    const inside = after("1.2.1.1.1", ["1.2.1.1", "1"]);
    expect(groupedSpot(groups, inside)).toEqual(at("1.2.1.1.1"));
    // The root itself counts as inside.
    const atRoot = after("1.2.1.1.1", ["1.2"]);
    expect(groupedSpot(groups, atRoot)).toEqual(at("1.2.1.1.1"));
  });

  it("balances when the importers lie above or beside the group", () => {
    const spot = after("1.1.2.1", ["1.1", "1.2", "1"]);
    expect(groupedSpot([group("1.1.2", 3, 1)], spot)).toEqual(at("1.1.2"));
  });

  it("never changes a spot on the side before", () => {
    const spot = before("1.2.1.2");
    expect(groupedSpot([group("1.2", 9, 4)], spot)).toEqual({
      anchor: "1.2.1.2",
      side: "before",
    });
  });

  it("takes the innermost of two groups that hold the spot", () => {
    const groups = [group("1.1", 3), group("1.1.1.1", 3, 2)];
    const deep = after("1.1.1.1.1.1");
    expect(groupedSpot(groups, deep)).toEqual(at("1.1.1.1.2"));
    expect(groupedSpot(groups, after("1.1.1.2"))).toEqual(at("1.1"));
  });
});

describe("groupsAfter", () => {
  it("starts a group at the anchor of a spot outside every group", () => {
    const next = groupsAfter([], after("1.2"), at("1.2"));
    expect(next).toEqual([group("1.2", 1)]);
  });

  it("starts no group for a spot on the side before", () => {
    const spot = before("1.2");
    expect(groupsAfter([], spot, spot)).toEqual([]);
    // Inside a group it moves no count either.
    const groups = [group("1.2", 3, 1)];
    const inside = before("1.2.1");
    expect(groupsAfter(groups, inside, inside)).toEqual(groups);
  });

  it("counts an insert at the spot's own anchor as chained", () => {
    const next = groupsAfter([group("1.2", 1)], after("1.2.2"), at("1.2.2"));
    expect(next).toEqual([group("1.2", 2)]);
  });

  it("counts an insert after the block anchor as grouped", () => {
    const spot = after("1.2.1.1.1");
    const next = groupsAfter([group("1.2", 3)], spot, at("1.2"));
    expect(next).toEqual([group("1.2", 3, 1)]);
    // Also when the block anchor is the spot's own anchor, the last leaf of the group.
    const last = after("1.2.2");
    const again = groupsAfter([group("1.2", 3, 2)], last, at("1.2.2"));
    expect(again).toEqual([group("1.2", 3, 3)]);
  });

  it("counts an insert of a full chain as chained when the leaf did not go after the block", () => {
    const groups = [group("1.2", 3, 1)];
    // A node inside the group imports the file, so the spot was kept.
    const held = after("1.2.1.1.1", ["1.2.1.1"]);
    const kept = groupsAfter(groups, held, at("1.2.1.1.1"));
    expect(kept).toEqual([group("1.2", 4, 1)]);
    // The tree refused the block anchor, so the caller used the spot.
    const refused = after("1.2.2");
    const fellBack = groupsAfter(groups, refused, at("1.2.2"));
    expect(fellBack).toEqual([group("1.2", 4, 1)]);
  });

  it("moves every root that an insert elsewhere moved", () => {
    const groups = [group("1.2.1", 3, 2), group("1.1", 2)];
    // After 1.2 the old subtree is 1.2.1, so the root 1.2.1 becomes 1.2.1.1; a group starts at 1.2.
    const afterIt = groupsAfter(groups, after("1.2"), at("1.2"));
    expect(afterIt).toEqual([
      group("1.2.1.1", 3, 2),
      group("1.1", 2),
      group("1.2", 1),
    ]);
    // Before 1.2 the old subtree is 1.2.2.
    const spot = before("1.2");
    expect(groupsAfter(groups, spot, spot)).toEqual([
      group("1.2.2.1", 3, 2),
      group("1.1", 2),
    ]);
    expect(groups).toEqual([group("1.2.1", 3, 2), group("1.1", 2)]);
  });

  it("counts in the innermost group and leaves a root at its own block anchor", () => {
    const groups = [group("1.1", 3), group("1.1.1.1", 3)];
    const spot = after("1.1.1.1.1.1.1");
    expect(groupsAfter(groups, spot, at("1.1.1.1"))).toEqual([
      group("1.1", 3),
      group("1.1.1.1", 3, 1),
    ]);
  });
});
