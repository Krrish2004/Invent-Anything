import { posix, win32 } from "node:path";

import { ok } from "../result.js";
import type { Result } from "../result.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { asNestedSource, nestedInventions } from "./inventionNested.js";
import type { NestedLeaf } from "./inventionNested.js";
import { nestedFolder, nestedPathProblem } from "./inventionNestedSource.js";
import { postOrder } from "./inventionTreeShape.js";
import { violation } from "./inventionViolation.js";
import type { InventionViolation } from "./inventionViolation.js";

/**
 * The fields of a new decision the checks below read. It is wide on purpose: every member of the
 * decide and planner decision unions fits it, whether or not the source union already has the
 * `invention` kind.
 */
export interface NestedDecision {
  readonly kind: string;
  readonly files?: readonly string[];
  readonly depends_on?: readonly string[];
  readonly existing?: {
    readonly source: { readonly kind: string; readonly path?: string };
  };
  readonly mounts?: object;
  readonly reuses?: { readonly catalog: string };
}

type Checked = Result<null, InventionViolation>;

/** True when the path is the folder or lies below it, by whole segments: `mm` holds `mm/a.c`, not `mm2/a.c`. */
const holds = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

/** Absolute in the posix or in the win32 form, so the answer does not depend on the machine that asks. */
const isAbsolutePath = (path: string): boolean =>
  posix.isAbsolute(path) || win32.isAbsolute(path);

/**
 * An existing leaf is pinned when it is submitted, before its mount or its reuse is looked at, so
 * `existing` together with `mounts` or `reuses` would record a link that nothing ever checks.
 */
const checkLinks = (id: string, decision: NestedDecision): Checked => {
  const links = [
    ...(decision.mounts === undefined ? [] : ["mounts"]),
    ...(decision.reuses === undefined ? [] : ["reuses"]),
  ].join(" and ");
  return decision.existing === undefined || links === ""
    ? ok(null)
    : violation(
        "not_buildable",
        id,
        `Node ${id} is an existing leaf; it is pinned, not built, so ${links} would never be checked. Drop ${links} or drop existing.`,
      );
};

/** A catalog is read by its absolute path when the build is submitted, so a relative one is refused now. */
const checkCatalog = (id: string, decision: NestedDecision): Checked => {
  const catalog = decision.reuses?.catalog;
  return catalog === undefined || isAbsolutePath(catalog)
    ? ok(null)
    : violation(
        "not_buildable",
        id,
        `The catalog of reuses must be an absolute path, but "${catalog}" is relative. Give the full path of the catalog file.`,
      );
};

/** The nested leaves of the other nodes: a node is never compared with itself. */
const otherNested = (ledger: InventionLedger, id: string): NestedLeaf[] =>
  nestedInventions(ledger).filter((leaf) => leaf.node_id !== id);

// The same files as `ownedPaths` of inventionNamedPaths.ts. That file calls this one, so it cannot
// be imported here.
const ownedPaths = (other: InventionNode): readonly string[] => [
  ...(other.decision?.kind === "buildable" ? (other.decision.files ?? []) : []),
  ...(other.build?.files.map((built) => built.path) ?? []),
];

/** The first file, by the post-order of its owner, that another node plans or built in the folder. */
const fileInside = (
  ledger: InventionLedger,
  id: string,
  folder: string,
): { readonly owner: string; readonly file: string } | undefined => {
  for (const owner of postOrder(ledger.nodes)) {
    const other = ledger.nodes[owner];
    if (owner === id || other === undefined) continue;
    const file = ownedPaths(other).find((path) =>
      holds(folder, nestedFolder(path)),
    );
    if (file !== undefined) return { owner, file };
  }
  return undefined;
};

/** How the new folder collides with the folder of another nested invention, and the ways out. */
const overlapText = (folder: string, other: NestedLeaf): string => {
  const theirs = `the nested invention of node ${other.node_id}`;
  if (!holds(other.path, folder))
    return `The folder ${folder} holds ${other.path}, the folder of ${theirs}. Choose a folder that does not hold it, or reopen node ${other.node_id} and plan its work inside the new nested invention.`;
  const where =
    other.path === folder
      ? `is already the folder of ${theirs}`
      : `lies inside ${other.path}, the folder of ${theirs}`;
  return `The folder ${folder} ${where}. Choose a folder outside ${other.path}, or put this work into that invention.`;
};

/** A nested invention: a sound folder, no dependency, and a folder nothing else of this tree is in. */
const checkNestedLeaf = (
  ledger: InventionLedger,
  id: string,
  path: string,
  dependsOn: readonly string[],
): Checked => {
  const problem = nestedPathProblem(path);
  if (problem !== undefined) return violation("not_buildable", id, problem);
  if (dependsOn.length > 0)
    return violation(
      "invalid_dependency",
      id,
      `A nested invention is self-contained and cannot depend on nodes of this tree, but depends_on names ${dependsOn.join(", ")}. Give an empty depends_on and use no file of another node: the invention declares what it needs from outside, and a later leaf of this tree joins it to the rest.`,
    );
  const folder = nestedFolder(path);
  const other = otherNested(ledger, id).find(
    (leaf) => holds(leaf.path, folder) || holds(folder, leaf.path),
  );
  if (other !== undefined)
    return violation("file_owned_elsewhere", id, overlapText(folder, other));
  const taken = fileInside(ledger, id, folder);
  return taken === undefined
    ? ok(null)
    : violation(
        "file_owned_elsewhere",
        id,
        `The folder ${folder} cannot hold a nested invention: node ${taken.owner} owns ${taken.file} inside it. Choose a folder in which no node of this tree has a file, or reopen node ${taken.owner} and plan that file elsewhere.`,
      );
};

/** The nested leaf whose folder holds the path; of folders that nest, the longest, as in nestedOwnerOf. */
const holderOf = (
  others: readonly NestedLeaf[],
  path: string,
): NestedLeaf | undefined => {
  const target = nestedFolder(path);
  const inside = others.filter((leaf) => holds(leaf.path, target));
  const [holder] = inside.sort((a, b) => b.path.length - a.path.length);
  return holder;
};

/** A leaf that is built in this tree plans no file inside the folder of another node's nested invention. */
const checkPlannedFiles = (
  ledger: InventionLedger,
  id: string,
  files: readonly string[],
): Checked => {
  if (files.length === 0) return ok(null);
  const others = otherNested(ledger, id);
  for (const file of files) {
    const holder = holderOf(others, file);
    if (holder !== undefined)
      return violation(
        "file_owned_elsewhere",
        id,
        `The planned file ${file} lies inside ${holder.path}, the folder of the nested invention of node ${holder.node_id}. Plan a file outside ${holder.path}, or put this work into that invention.`,
      );
  }
  return ok(null);
};

/**
 * The rules a NEW buildable decision passes in a tree that may hold nested inventions, after two
 * rules for links: `existing` goes with neither `mounts` nor `reuses`, and `reuses.catalog` is an
 * absolute path. A nested decision needs a sound folder, an empty `depends_on` and a folder in which
 * no other node has a file or a nested invention; any other leaf plans no file inside another node's
 * nested folder. Decisions of other kinds pass. It runs only where new decisions arrive
 * (`newDecisionGuard`): event replay and adoption apply decisions without it, so old ledgers load.
 */
export const checkNestedDecision = (
  ledger: InventionLedger,
  node: InventionNode,
  decision: NestedDecision,
): Result<null, InventionViolation> => {
  if (decision.kind !== "buildable") return ok(null);
  const id = node.node_id;
  const linked = checkLinks(id, decision);
  if (!linked.ok) return linked;
  const catalog = checkCatalog(id, decision);
  if (!catalog.ok) return catalog;
  const source =
    decision.existing === undefined
      ? undefined
      : asNestedSource(decision.existing.source);
  return source === undefined
    ? checkPlannedFiles(ledger, id, decision.files ?? [])
    : checkNestedLeaf(ledger, id, source.path, decision.depends_on ?? []);
};
