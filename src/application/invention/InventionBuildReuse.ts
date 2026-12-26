import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionCatalogEntry } from "../../domain/invention/inventionCatalog.js";
import type {
  InventionBuildFile,
  InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import { violation } from "../../domain/invention/inventionModel.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import { reuseMatches } from "../../domain/invention/inventionReuse.js";
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";

const OPERATION = "submit_invention_build";

/** Reads a catalog's entries. */
export type ReadCatalog = (
  catalog: string,
  operation: string,
) => Promise<Result<readonly InventionCatalogEntry[], AnalysisError>>;

/** When the node reuses a catalog entry, its files must still hold the entry's digests; returns the entry id. */
export const checkReuse = async (
  readCatalog: ReadCatalog | undefined,
  ledger: InventionLedger,
  nodeId: string,
  files: readonly InventionBuildFile[],
): Promise<Result<string | undefined, AnalysisError | InventionViolation>> => {
  const node = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : null;
  const reuses =
    node?.decision?.kind === "buildable" ? node.decision.reuses : undefined;
  if (reuses === undefined) return ok(undefined);
  if (readCatalog === undefined)
    return err(
      new AnalysisInputError(
        OPERATION,
        { userMessage: "This IA keeps no catalog to reuse from." },
        [{ path: ["reuses"], reason: "invalid_value" }],
      ),
    );
  const entries = await readCatalog(reuses.catalog, OPERATION);
  if (!entries.ok) return entries;
  const entry = entries.value.find((item) => item.entry_id === reuses.entry_id);
  if (entry === undefined)
    return violation(
      "catalog_drift",
      nodeId,
      `Catalog ${reuses.catalog} has no entry ${reuses.entry_id}; the catalog has drifted.`,
    );
  const matched = reuseMatches(entry, files, nodeId);
  return matched.ok ? ok(entry.entry_id) : matched;
};
