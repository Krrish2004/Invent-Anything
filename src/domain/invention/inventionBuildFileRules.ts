import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  INVENTION_NODE_LOC_LIMIT,
  INVENTION_NODE_LOC_SPILL_LIMIT,
} from "./inventionLedger.js";
import type { InventionBuildFile, InventionLedger } from "./inventionLedger.js";
import { plansOnlyTests } from "./inventionTestOnlyLeaf.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";

/** Sum the line counts of a build's files. */
export const sumBuildLoc = (files: readonly InventionBuildFile[]): number =>
  files.reduce((total, entry) => total + entry.loc, 0);

/** True when the line count is over the 120-line target (still allowed up to the spill limit). */
export const isSpilled = (loc: number): boolean =>
  loc > INVENTION_NODE_LOC_LIMIT;

const ownerElsewhere = (
  ledger: InventionLedger,
  nodeId: string,
  path: string,
): boolean =>
  Object.values(ledger.nodes).some(
    (other) =>
      other.node_id !== nodeId &&
      other.build?.files.some((built) => built.path === path) === true,
  );

/** Check a build's files are present, small enough and not owned by another node. */
export const checkBuildFiles = (
  ledger: InventionLedger,
  nodeId: string,
  files: readonly InventionBuildFile[],
): Result<null, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const decision = found.value.decision;
  const pinned =
    decision?.kind === "buildable" && decision.existing !== undefined;
  if (decision?.kind === "buildable" && !pinned && files.length === 0)
    return violation(
      plansOnlyTests(decision.files) ? "no_source_files" : "files_required",
      nodeId,
      `Node ${nodeId} is buildable; submit at least one source file.`,
    );
  const loc = sumBuildLoc(files);
  if (loc > INVENTION_NODE_LOC_SPILL_LIMIT)
    return violation(
      "loc_limit",
      nodeId,
      `Files hold ${loc} lines, over the spill limit of ${INVENTION_NODE_LOC_SPILL_LIMIT} (target ${INVENTION_NODE_LOC_LIMIT}); split the node.`,
    );
  const taken = files.find((entry) =>
    ownerElsewhere(ledger, nodeId, entry.path),
  );
  return taken === undefined
    ? ok(null)
    : violation(
        "file_owned_elsewhere",
        nodeId,
        `Path ${taken.path} belongs to another node; choose a different path.`,
      );
};
