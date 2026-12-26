import { createHash } from "node:crypto";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import { INVENTION_ROOT_ID } from "./inventionLedger.js";
import type { InventionBuild, InventionLedger } from "./inventionLedger.js";
import { inventionPhase } from "./inventionProgress.js";
import { inventionStatuses, isUnintegratedSplit } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { childIdsOf, preOrder } from "./inventionTreeShape.js";

/** A file a nested invention recorded: its path from the nested folder and the sha256 of its content. */
export interface NestedFile {
  readonly path: string;
  readonly sha256: string;
}

// A leaf of the nested invention that is pinned itself: its software and the recorded pin digest.
interface PinnedLeaf {
  readonly node_id: string;
  readonly source: InventionExistingSource;
  readonly digest: string;
}

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

// Passing builds, oldest first. Build ids order them, not node ids, so a regroup changes nothing.
// A split without integration tests completes with its children; a build it keeps is left out, as
// reverify and the change scan leave it out.
const passingBuilds = (ledger: InventionLedger): InventionBuild[] =>
  preOrder(ledger.nodes)
    .flatMap((id) => {
      const node = ledger.nodes[id];
      const build = node?.build;
      const counts = node !== undefined && !isUnintegratedSplit(node);
      return counts && build?.passed === true ? [build] : [];
    })
    .sort((a, b) => a.build_id - b.build_id);

// The order of the default string sort, as inventionMount.ts sorts its lines.
const byPath = (a: NestedFile, b: NestedFile): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/**
 * The build files and the test files of every passing build, one entry per path, sorted by path.
 * A build that a split with integration `none` kept is left out. When two builds record one path,
 * the first wins: the entry of the older build.
 */
export const nestedRecordedFiles = (ledger: InventionLedger): NestedFile[] => {
  const seen = new Map<string, NestedFile>();
  for (const build of passingBuilds(ledger))
    for (const { path, sha256 } of [...build.files, ...build.test_files])
      if (!seen.has(path)) seen.set(path, { path, sha256 });
  return [...seen.values()].sort(byPath);
};

/** Every node whose decision names existing software and whose build recorded a pin, in pre-order. */
export const nestedPinnedLeaves = (ledger: InventionLedger): PinnedLeaf[] =>
  preOrder(ledger.nodes).flatMap((id) => {
    const node = ledger.nodes[id];
    const digest = node?.build?.pin?.digest;
    const decision = node?.decision;
    if (digest === undefined || decision?.kind !== "buildable") return [];
    const source = decision.existing?.source;
    return source === undefined ? [] : [{ node_id: id, source, digest }];
  });

/**
 * The digest a parent pins a nested invention by. Null unless the root is complete; else the sha256
 * of the sorted, de-duplicated lines `file:<path>:<sha256>` for every build file of a passing build
 * (test files are left out, and so is a build that a split with integration `none` kept) and
 * `pin:<digest>` for every pinned leaf, joined by a newline. No line holds a node id, so a regroup
 * in the nested invention changes nothing.
 */
export const nestedDigest = (
  ledger: InventionLedger,
  statuses: Statuses = inventionStatuses(ledger),
): string | null => {
  if (statuses.get(INVENTION_ROOT_ID) !== "complete") return null;
  const lines = [
    ...passingBuilds(ledger).flatMap((build) =>
      build.files.map((file) => `file:${file.path}:${file.sha256}`),
    ),
    ...nestedPinnedLeaves(ledger).map((leaf) => `pin:${leaf.digest}`),
  ];
  const unique = [...new Set(lines)].sort();
  return createHash("sha256").update(unique.join("\n")).digest("hex");
};

const isLeaf = (ledger: InventionLedger, id: string): boolean =>
  !childIdsOf(id).some((child) => Object.hasOwn(ledger.nodes, child));

/** How far a nested invention is, as text: `12 of 30 leaves complete, phase building`. */
export const nestedProgress = (
  ledger: InventionLedger,
  statuses: Statuses = inventionStatuses(ledger),
): string => {
  const leaves = Object.keys(ledger.nodes).filter((id) => isLeaf(ledger, id));
  const complete = leaves.filter((id) => statuses.get(id) === "complete");
  const phase = inventionPhase(ledger, statuses);
  return `${complete.length} of ${leaves.length} leaves complete, phase ${phase}`;
};
