import { ok } from "../result.js";
import type { Result } from "../result.js";
import type { InventionCatalogEntry } from "./inventionCatalog.js";
import { violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";

/**
 * Check that a node's files still hold every file of a catalog entry: each
 * entry digest must appear among them, else the catalog has drifted.
 */
export const reuseMatches = (
  entry: InventionCatalogEntry,
  files: readonly { path: string; sha256: string }[],
  nodeId: string = entry.node_id,
): Result<null, InventionViolation> => {
  const present = new Set(files.map((file) => file.sha256));
  const missing = entry.files.find((file) => !present.has(file.sha256));
  if (missing !== undefined)
    return violation(
      "catalog_drift",
      nodeId,
      `Catalog entry ${entry.entry_id} lists ${missing.path} (sha256 ${missing.sha256}), which the node's files do not contain; the catalog has drifted.`,
    );
  return ok(null);
};
