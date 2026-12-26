import { ok, type Result } from "../result.js";
import { upstreamClosure } from "./inventionBuildAdmission.js";
import { fileOwnerLookup, type FileOwner } from "./inventionFileOwners.js";
import type { InventionLedger } from "./inventionLedger.js";
import { violation, type InventionViolation } from "./inventionModel.js";
import { precedesInPostOrder } from "./inventionTreeShape.js";

/** A single lookup for consumers that ask about a path outside an import audit. */
export const ownerOf = (
  ledger: InventionLedger,
  path: string,
): FileOwner | undefined => fileOwnerLookup(ledger)(path);

const refusalFor = (
  nodeId: string,
  file: string,
  target: string,
  owner: FileOwner,
): Result<never, InventionViolation> => {
  if (owner.planned && !precedesInPostOrder(owner.id, nodeId))
    return violation(
      "tree_order",
      nodeId,
      `File ${file} imports ${target}, planned for node ${owner.id}, which is built after ${nodeId}. Swap or regroup so ${owner.id} comes first, or move the shared code into a node upstream of ${nodeId}.`,
    );
  return violation(
    "undeclared_dependency",
    nodeId,
    `File ${file} imports ${target}, owned by node ${owner.id}, which is not upstream of ${nodeId}. Add ${owner.id} to depends_on (it must be built earlier) or remove the import.`,
  );
};

interface Missing {
  readonly file: string;
  readonly target: string;
  readonly owner: FileOwner;
}

/** Most missing imports a refusal lists; the node ids to add are always all named. */
const LISTED = 8;

/** One refusal naming every node to add, so a replan fixes them together, not one per round. */
const allMissing = (
  nodeId: string,
  missing: readonly Missing[],
): Result<never, InventionViolation> => {
  const ids = [...new Set(missing.map(({ owner }) => owner.id))];
  const listed = missing
    .slice(0, LISTED)
    .map(
      ({ file, target, owner }) =>
        `${file} imports ${target} (node ${owner.id})`,
    );
  const more =
    missing.length > LISTED ? `; and ${missing.length - LISTED} more` : "";
  const names =
    ids.length === 1
      ? ids[0]
      : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
  return violation(
    "undeclared_dependency",
    nodeId,
    `These imports are owned by nodes that are not upstream of ${nodeId}: ${listed.join("; ")}${more}. Add ${names} to depends_on (they must be built earlier) or remove those imports.`,
  );
};

/**
 * Refuse imports of files owned by nodes that are not upstream of the building node. A file
 * planned for a node built later is an ordering fault and is refused on its own; otherwise every
 * missing dependency is named in one refusal (one alone keeps the single-import wording).
 */
export const undeclaredImports = (
  ledger: InventionLedger,
  nodeId: string,
  importsByFile: ReadonlyMap<string, readonly string[]>,
): Result<null, InventionViolation> => {
  const allowed = new Set(upstreamClosure(ledger, nodeId));
  const missing: Missing[] = [];
  const seen = new Set<string>();
  const lookup = fileOwnerLookup(ledger);
  for (const [file, imported] of importsByFile) {
    for (const target of imported) {
      const owner = lookup(target);
      if (owner === undefined || owner.id === nodeId || allowed.has(owner.id))
        continue;
      if (owner.planned && !precedesInPostOrder(owner.id, nodeId))
        return refusalFor(nodeId, file, target, owner);
      if (seen.has(`${file}\u0000${target}`)) continue;
      seen.add(`${file}\u0000${target}`);
      missing.push({ file, target, owner });
    }
  }
  const [only] = missing;
  if (only === undefined) return ok(null);
  return missing.length === 1
    ? refusalFor(nodeId, only.file, only.target, only.owner)
    : allMissing(nodeId, missing);
};
