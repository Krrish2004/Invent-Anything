import { ok } from "../result.js";
import type { Result } from "../result.js";
import { upstreamClosure } from "./inventionBuildAdmission.js";
import { addDependency } from "./inventionDepend.js";
import { orderUnits } from "./inventionDependencyGraph.js";
import { fileOwnerLookup } from "./inventionFileOwners.js";
import { insertedId, insertLeaf } from "./inventionInsert.js";
import type { InventionInsertSide } from "./inventionInsert.js";
import type { InventionLedger } from "./inventionLedger.js";
import { violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { nestedSourceOf } from "./inventionNested.js";
import { groupedSpot, groupsAfter } from "./inventionPlacementGroups.js";
import type { PlacementGroup } from "./inventionPlacementGroups.js";
import {
  isWithinSubtree,
  postOrder,
  precedesInPostOrder,
} from "./inventionTreeShape.js";

/** Where one new file's leaf was placed. */
export type InventionPlacement = {
  readonly path: string;
  readonly anchor: string;
  readonly side: InventionInsertSide;
  readonly leafId: string;
  readonly title: string;
  readonly goal: string;
  readonly depends_on: readonly string[];
};

type Placed = ReadonlyMap<string, string>;
/** An existing node that imports a placed file and must now depend on its leaf. */
export interface InventionAddedDependency {
  readonly node_id: string;
  readonly on: string;
}

type Outcome = Result<
  {
    readonly placements: readonly InventionPlacement[];
    readonly dependencies: readonly InventionAddedDependency[];
    readonly ledger: InventionLedger;
  },
  InventionViolation
>;

// A file the tree owns is not new; one in a nested invention's folder belongs to that invention.
const ownedRefusal = (
  ledger: InventionLedger,
  path: string,
  id: string,
): Result<never, InventionViolation> =>
  violation(
    "file_owned_elsewhere",
    id,
    nestedSourceOf(ledger.nodes[id]) === undefined
      ? `File ${path} already belongs to node ${id}; it is not new.`
      : `File ${path} lies in the folder of the nested invention at node ${id}; extend that invention in its own folder, not this tree.`,
  );

const humanize = (path: string): string => {
  const parts = path.split("/");
  const stem = (parts.pop() ?? path).split(".")[0] ?? path;
  const words = stem
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .split(/[\s_-]+/u)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
  if (words.length > 1 && words[0] === parts.at(-1)?.toLowerCase())
    words.shift();
  const text = words.join(" ") || stem;
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const lastLeaf = (ledger: InventionLedger): string =>
  postOrder(ledger.nodes)
    .filter((id) => !Object.hasOwn(ledger.nodes, `${id}.1`))
    .at(-1) ?? "1";

const sortedBy = (ids: Iterable<string>, dir: 1 | -1): string[] =>
  [...new Set(ids)].sort((a, b) =>
    a === b ? 0 : precedesInPostOrder(a, b) ? -dir : dir,
  );

const owners = (
  paths: readonly string[],
  ownerOf: (path: string) => string | undefined,
): string[] =>
  paths.flatMap((path) => {
    const id = ownerOf(path);
    return id === undefined ? [] : [id];
  });

/** Owners of the files importing `path`; an importer not yet placed counts through its own importers. */
const importerOwners = (
  path: string,
  imports: ReadonlyMap<string, readonly string[]>,
  ownerOf: (path: string) => string | undefined,
  seen: ReadonlySet<string> = new Set([path]),
): string[] =>
  [...imports]
    .filter(([q, list]) => !seen.has(q) && list.includes(path))
    .flatMap(([q]) => {
      const owner = ownerOf(q);
      return owner !== undefined
        ? [owner]
        : importerOwners(q, imports, ownerOf, new Set([...seen, q]));
    });

type Spot = {
  anchor: string;
  side: InventionInsertSide;
  deps: string[];
  importers: string[];
};

const spotFor = (
  path: string,
  ledger: InventionLedger,
  imports: ReadonlyMap<string, readonly string[]>,
  ownerOf: (path: string) => string | undefined,
): Result<Spot, InventionViolation> => {
  const deps = sortedBy(owners(imports.get(path) ?? [], ownerOf), 1);
  const importers = sortedBy(importerOwners(path, imports, ownerOf), 1);
  const latest = deps.at(-1);
  if (latest === undefined) {
    const earliest = importers[0];
    return ok(
      earliest === undefined
        ? { anchor: lastLeaf(ledger), side: "after", deps, importers }
        : { anchor: earliest, side: "before", deps, importers },
    );
  }
  const early = importers.find(
    (id) => isWithinSubtree(latest, id) || !precedesInPostOrder(latest, id),
  );
  return early === undefined
    ? ok({ anchor: latest, side: "after", deps, importers })
    : violation(
        "tree_order",
        early,
        `File ${path} imports ${latest} but is imported by ${early}, which is built before ${latest}. Swap or regroup so ${early} comes after, or drop an import.`,
      );
};

/**
 * Place each new file as a leaf after its latest dependency or before its earliest importer,
 * dependencies first. From the fourth leaf after one anchor on, a leaf joins a balanced group
 * after that anchor, so many files that share a dependency do not push the tree past its depth.
 */
export const placeFiles = (
  ledger: InventionLedger,
  files: readonly { readonly path: string; readonly loc: number }[],
  imports: ReadonlyMap<string, readonly string[]>,
): Outcome => {
  const ownedBy = fileOwnerLookup(ledger);
  for (const file of files) {
    const owner = ownedBy(file.path);
    if (owner !== undefined) return ownedRefusal(ledger, file.path, owner.id);
  }
  const loc = new Map(files.map((file) => [file.path, file.loc]));
  const order = orderUnits(files, imports).units.flatMap((unit) => unit.paths);
  let current = ledger;
  let placed: Placed = new Map();
  let placements: readonly InventionPlacement[] = [];
  let groups: readonly PlacementGroup[] = [];
  for (const path of order) {
    // One lookup per turn: every insert moves node ids, so the owners change with the ledger.
    const treeOwner = fileOwnerLookup(current);
    const ownerOf = (p: string) => placed.get(p) ?? treeOwner(p)?.id;
    const spot = spotFor(path, current, imports, ownerOf);
    if (!spot.ok) return spot;
    const title = humanize(path).slice(0, 200);
    const goal = `Build ${path} (${loc.get(path) ?? 0} lines).`;
    const leaf = { title, goal, integration: "none" } as const;
    // A balanced spot the tree refuses (its group is too deep) gives way to the plain spot.
    // The command, the ids and the dependencies all follow the anchor that was really used.
    const balanced = groupedSpot(groups, spot.value);
    const tried = insertLeaf(current, balanced.anchor, balanced.side, leaf);
    const { anchor, side } = tried.ok ? balanced : spot.value;
    const inserted = tried.ok ? tried : insertLeaf(current, anchor, side, leaf);
    if (!inserted.ok) return inserted;
    const remap = (id: string) => insertedId(anchor, side, id);
    groups = groupsAfter(groups, spot.value, { anchor, side });
    current = inserted.value.ledger;
    placed = new Map([
      ...[...placed].map(([p, id]) => [p, remap(id)] as const),
      [path, inserted.value.leafId],
    ]);
    // Anchors stay as of their own step, because the inserts replay in order;
    // earlier leaf ids and dependencies move with this insertion.
    placements = [
      ...placements.map((earlier) => ({
        ...earlier,
        leafId: remap(earlier.leafId),
        depends_on: earlier.depends_on.map(remap),
      })),
      {
        path,
        anchor,
        side,
        leafId: inserted.value.leafId,
        title,
        goal,
        depends_on: sortedBy(spot.value.deps.map(remap), 1),
      },
    ];
  }
  return withDependencies(current, placements, imports, placed);
};

/** Existing importers of a placed file depend on its leaf unless it is already upstream; new leaves get theirs when decided. */
const withDependencies = (
  ledger: InventionLedger,
  placements: readonly InventionPlacement[],
  imports: ReadonlyMap<string, readonly string[]>,
  placed: Placed,
): Outcome => {
  const leaves = new Set(placed.values());
  // One lookup serves every turn: a dependency changes a decision, never who owns a file.
  const treeOwner = fileOwnerLookup(ledger);
  let current = ledger;
  let dependencies: readonly InventionAddedDependency[] = [];
  for (const { path, leafId } of placements)
    for (const [importer, list] of imports) {
      const owner = list.includes(path) ? treeOwner(importer)?.id : undefined;
      if (owner === undefined || leaves.has(owner)) continue;
      if (upstreamClosure(current, owner).includes(leafId)) continue;
      const added = addDependency(current, owner, leafId);
      if (!added.ok) return added;
      current = added.value;
      dependencies = [...dependencies, { node_id: owner, on: leafId }];
    }
  return ok({ placements, dependencies, ledger: current });
};
