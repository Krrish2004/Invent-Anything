import { join } from "node:path";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { nestedPathProblem } from "../../domain/invention/inventionNestedSource.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { linkedPorts } from "./InventionLinkedLedgerPorts.js";

const OPERATION = "invent";

/**
 * The folder of a nested invention as every call on it must name it, so the queue, the lock and
 * the ledger cache see one key: the real path from the probe (which makes the folder when `create`
 * is set and answers null when it is missing), else the plain join.
 */
export const nestedChildFolder = async (
  context: InventionServiceContext,
  workspace: string,
  path: string,
  create: boolean,
): Promise<Result<string | null, AnalysisError>> => {
  const { nestedWorkspace } = linkedPorts(context.probe);
  if (nestedWorkspace === undefined) return ok(join(workspace, path));
  return nestedWorkspace(workspace, path, OPERATION, create);
};

/** The ledger in the folder of a nested invention, read with no side effect when the probe can; null when the folder has none. */
export const nestedLedgerIn = (
  context: InventionServiceContext,
  child: string,
): Promise<Result<InventionLedger | null, AnalysisError>> => {
  const { readLinkedLedger } = linkedPorts(context.probe);
  return readLinkedLedger === undefined
    ? context.store.read(child, OPERATION)
    : readLinkedLedger(child, OPERATION);
};

/**
 * The ledger of the nested invention in `path`, for a look that changes nothing. Null when the
 * path cannot hold a nested invention, or its folder or its ledger is missing or cannot be read.
 */
export const nestedChildLedger = async (
  context: InventionServiceContext,
  workspace: string,
  path: string,
): Promise<InventionLedger | null> => {
  if (nestedPathProblem(path) !== undefined) return null;
  const folder = await nestedChildFolder(context, workspace, path, false);
  if (!folder.ok || folder.value === null) return null;
  const loaded = await nestedLedgerIn(context, folder.value);
  return loaded.ok ? loaded.value : null;
};
