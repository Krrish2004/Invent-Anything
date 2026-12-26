import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { nestedFolder } from "./inventionNestedSource.js";
import type {
  InventionNestedSource,
  NestedRunnerKind,
} from "./inventionNestedSource.js";
import { postOrder } from "./inventionTreeShape.js";

/** How many levels of nested inventions one run may go down into. */
export const NESTED_MAX_DEPTH = 3;

/** One nested leaf of a ledger: its node, its folder from the workspace root and its runner when set. */
export interface NestedLeaf {
  readonly node_id: string;
  readonly path: string;
  readonly runner?: NestedRunnerKind;
}

// The widest view of an existing source. Code reads a source through it before it looks at the
// kind, so it type-checks whether or not the source union already has the `invention` member.
type AnySource = { readonly kind: string };

const isNestedSource = (source: AnySource): source is InventionNestedSource =>
  source.kind === "invention" &&
  "path" in source &&
  typeof source.path === "string";

/** The source as a nested invention when its kind is `invention` (and it has a path), else undefined. */
export const asNestedSource = (
  source: AnySource,
): InventionNestedSource | undefined =>
  isNestedSource(source) ? source : undefined;

/** The nested invention a node holds: the existing source of its buildable decision when that is a nested one. */
export const nestedSourceOf = (
  node: InventionNode | undefined,
): InventionNestedSource | undefined => {
  const decision = node?.decision;
  if (decision?.kind !== "buildable") return undefined;
  const source: AnySource | undefined = decision.existing?.source;
  return source === undefined ? undefined : asNestedSource(source);
};

const leafOf = (id: string, source: InventionNestedSource): NestedLeaf => ({
  node_id: id,
  path: nestedFolder(source.path),
  ...(source.runner !== undefined && { runner: source.runner }),
});

/** Every nested leaf of the ledger in post-order, each with its normalized folder. */
export const nestedInventions = (ledger: InventionLedger): NestedLeaf[] =>
  postOrder(ledger.nodes).flatMap((id) => {
    const source = nestedSourceOf(ledger.nodes[id]);
    return source === undefined ? [] : [leafOf(id, source)];
  });

const holds = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

/**
 * The nested leaf whose folder holds the path: the folder itself or anything below it, by whole
 * segments (`mm` holds `mm/src/a.c`, not `mm2/x.c`). Both sides are compared posix-normalized.
 * The node `except` is skipped; when folders nest, the longest one wins.
 */
export const nestedOwnerOf = (
  ledger: InventionLedger,
  path: string,
  except?: string,
): string | undefined => {
  const target = nestedFolder(path);
  // The sort is stable: of two leaves that name one folder, the first in post-order stays first.
  const [owner] = nestedInventions(ledger)
    .filter((leaf) => leaf.node_id !== except && holds(leaf.path, target))
    .sort((a, b) => b.path.length - a.path.length);
  return owner?.node_id;
};
