import { insertedId } from "./inventionInsert.js";
import type { InventionInsertSide } from "./inventionInsert.js";
import { isWithinSubtree } from "./inventionTreeShape.js";

/**
 * The leaves one placement call inserted after one original anchor. `root` is the id where that
 * anchor stood (the split of the first insert has it since), `chained` counts the inserts placed
 * the old way, each next to its own anchor, and `grouped` counts the balanced ones.
 */
export interface PlacementGroup {
  readonly root: string;
  readonly chained: number;
  readonly grouped: number;
}

/** How many inserts of one group keep the old placement before the group is balanced. */
export const CHAIN_LIMIT = 3;

type InsertAt = { readonly anchor: string; readonly side: InventionInsertSide };
type Spot = InsertAt & { readonly importers: readonly string[] };

const oneBits = (count: number): number =>
  count.toString(2).replaceAll("0", "").length;

/**
 * The block a balanced group of `elements` elements (one or more) takes its next leaf after:
 * `root` followed by one `.2` for every one bit of the count but the first. The blocks down that
 * path hold as many elements as the one bits say, largest first, and the first element is the
 * whole old chain; so the depth of the group grows with the logarithm of the count.
 */
export const blockAnchor = (root: string, elements: number): string =>
  `${root}${".2".repeat(Math.max(0, oneBits(elements) - 1))}`;

// The innermost group whose subtree holds the node: a later insert at an ancestor of a group's
// root starts a group around it.
const groupOf = (
  groups: readonly PlacementGroup[],
  id: string,
): PlacementGroup | undefined => {
  const [innermost] = groups
    .filter((group) => isWithinSubtree(group.root, id))
    .sort((a, b) => b.root.length - a.root.length);
  return innermost;
};

// The block anchor a spot's leaf takes in its group, or undefined while the chain goes on: on
// the side `before`, under the limit, or when a node that imports the file lies inside the group.
// A balanced leaf lands after every leaf of its group, so after its dependencies and before
// every importer outside the group, but an importer inside the group could not follow it.
const balancedAnchor = (
  group: PlacementGroup,
  spot: Spot,
): string | undefined =>
  spot.side === "after" &&
  group.chained >= CHAIN_LIMIT &&
  !spot.importers.some((id) => isWithinSubtree(group.root, id))
    ? blockAnchor(group.root, group.grouped + 1)
    : undefined;

/**
 * Where to insert the leaf of a spot. A spot on the side `before`, outside every group or in a
 * group still under {@link CHAIN_LIMIT} is kept; past the limit the leaf goes after the group's
 * {@link blockAnchor}, unless a node that imports its file lies inside the group.
 */
export const groupedSpot = (
  groups: readonly PlacementGroup[],
  spot: Spot,
): InsertAt => {
  const group = groupOf(groups, spot.anchor);
  const anchor = group === undefined ? undefined : balancedAnchor(group, spot);
  return anchor === undefined
    ? { anchor: spot.anchor, side: spot.side }
    : { anchor, side: "after" };
};

/**
 * The groups after the leaf of `spot` was inserted at `used`: what {@link groupedSpot} answered,
 * or the spot itself when the tree refused that. Every root moves as the insert moved its node.
 * A spot on the side `after` then counts in its group, as grouped when the leaf went after the
 * block anchor and as chained when not, or starts a group at its anchor.
 */
export const groupsAfter = (
  groups: readonly PlacementGroup[],
  spot: Spot,
  used: InsertAt,
): PlacementGroup[] => {
  const found = groupOf(groups, spot.anchor);
  const counted = spot.side === "after" ? found : undefined;
  const moved = groups.map((group) => {
    // An insert at a root leaves the group there: the new split takes the root's id.
    const root =
      group.root === used.anchor
        ? group.root
        : insertedId(used.anchor, used.side, group.root);
    if (group !== counted) return { ...group, root };
    return balancedAnchor(group, spot) === used.anchor
      ? { ...group, root, grouped: group.grouped + 1 }
      : { ...group, root, chained: group.chained + 1 };
  });
  return spot.side === "after" && found === undefined
    ? [...moved, { root: spot.anchor, chained: 1, grouped: 0 }]
    : moved;
};
