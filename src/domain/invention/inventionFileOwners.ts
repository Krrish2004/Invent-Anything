import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { nestedInventions, nestedSourceOf } from "./inventionNested.js";
import { nestedFolder } from "./inventionNestedSource.js";

/** The node that owns a workspace file; `planned` while that node has not built (or pinned) it yet. */
export interface FileOwner {
  readonly id: string;
  readonly planned: boolean;
}

type OwnerLookup = (path: string) => FileOwner | undefined;
type Owners = Map<string, string>;

// The first node to name a path keeps it, as a scan of the nodes in ledger order finds it.
const claim = (owners: Owners, path: string, id: string): void => {
  if (!owners.has(path)) owners.set(path, id);
};

const plannedFiles = (node: InventionNode): readonly string[] =>
  node.decision?.kind === "buildable" ? (node.decision.files ?? []) : [];

interface NestedFolder {
  readonly path: string;
  readonly owner: FileOwner;
}

// Longest folder first, so of two nested folders that hold a path the inner one answers. The sort
// is stable: of two leaves that name one folder, the first in post-order stays first.
const nestedFolders = (ledger: InventionLedger): NestedFolder[] =>
  nestedInventions(ledger)
    .map((leaf) => ({
      path: leaf.path,
      owner: {
        id: leaf.node_id,
        planned: ledger.nodes[leaf.node_id]?.build?.pin === undefined,
      },
    }))
    .sort((a, b) => b.path.length - a.path.length);

const holds = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

/**
 * The owner of every workspace file of a ledger, from one pass over its nodes. The node whose
 * build holds the path wins (a failed build counts), then the node whose buildable decision plans
 * it, then the nested invention whose folder holds it, by whole segments (planned until that leaf
 * is pinned). Of two nodes that name one path the first in ledger order wins. The answers are
 * those of the ledger given: make a new lookup for a changed ledger.
 */
export const fileOwnerLookup = (ledger: InventionLedger): OwnerLookup => {
  const built: Owners = new Map();
  const planned: Owners = new Map();
  let hasNested = false;
  for (const node of Object.values(ledger.nodes)) {
    for (const file of node.build?.files ?? [])
      claim(built, file.path, node.node_id);
    for (const path of plannedFiles(node)) claim(planned, path, node.node_id);
    if (nestedSourceOf(node) !== undefined) hasNested = true;
  }
  // The tree is walked for nested leaves once, and only when the pass saw one.
  const folders = hasNested ? nestedFolders(ledger) : [];
  return (path) => {
    const builtBy = built.get(path);
    if (builtBy !== undefined) return { id: builtBy, planned: false };
    const plannedBy = planned.get(path);
    if (plannedBy !== undefined) return { id: plannedBy, planned: true };
    if (folders.length === 0) return undefined;
    const target = nestedFolder(path);
    return folders.find((folder) => holds(folder.path, target))?.owner;
  };
};
