import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  PublishInventionInput,
  SearchInventionCatalogInput,
} from "../../domain/invention/inventionAgentRequests.js";
import {
  catalogEntries,
  searchCatalog,
} from "../../domain/invention/inventionCatalog.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type {
  InventionCatalogSearchResult,
  InventionResult,
} from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const PUBLISH = "publish_invention";
const SEARCH = "search_invention_catalog";
/** Most node ids the line about changed leaves names; a tree holds thousands of leaves. */
const NAMED_LEAVES = 5;

const noCatalog = (operation: string, message: string): AnalysisError =>
  new AnalysisInputError(
    operation,
    { userMessage: message, conformsToInputContract: true },
    [{ path: ["catalog"], reason: "invalid_value" }],
  );

/** The entry ids the catalog holds already; none when the store cannot read a catalog. */
const publishedIds = async (
  context: InventionServiceContext,
  catalog: string,
): Promise<Result<ReadonlySet<string>, AnalysisError>> => {
  const { readCatalog } = context.store;
  if (readCatalog === undefined) return ok(new Set<string>());
  const held = await readCatalog(catalog, PUBLISH);
  if (!held.ok) return held;
  return ok(new Set(held.value.map((entry) => entry.entry_id)));
};

/** The one limitations line for the leaves left out because a recorded file changed. */
const changedNote = (ids: readonly string[]): string => {
  const named = ids.slice(0, NAMED_LEAVES).join(", ");
  const more = ids.length - NAMED_LEAVES;
  const which = more > 0 ? `${named} and ${more} more` : named;
  const left =
    ids.length === 1
      ? "1 complete leaf was left out because its"
      : `${ids.length} complete leaves were left out because their`;
  return `${left} recorded files changed on disk since the build (${which}). Run reverify_invention on the workspace, then publish again.`;
};

/**
 * Append to a catalog the workspace's complete buildable leaves that the
 * catalog does not hold yet (by `entry_id`) and whose recorded files still
 * measure the same on disk. `published` counts the entries appended; `now` is
 * injectable for tests.
 */
export const publishInWorkspace = async (
  context: InventionServiceContext,
  request: PublishInventionInput,
  now: () => string = () => new Date().toISOString(),
): Promise<Result<InventionResult, AnalysisError>> => {
  const { appendCatalog } = context.store;
  if (appendCatalog === undefined)
    return err(noCatalog(PUBLISH, "This store keeps no catalog."));
  const { workspace, catalog } = request;
  const loaded = await loadInventionLedger(context.store, workspace, PUBLISH);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const candidates = catalogEntries(ledger, workspace, now());
  if (candidates.length === 0)
    return ok({ ...projectInvention(ledger), published: 0 });
  // Read first: a catalog that cannot be read must not grow.
  const known = await publishedIds(context, catalog);
  if (!known.ok) return known;
  const changed = await changedBuildNodes(
    context.probe,
    workspace,
    ledger,
    candidates.map((entry) => entry.node_id),
  );
  const moved = new Set(changed);
  const fresh = candidates.filter(
    (entry) => !moved.has(entry.node_id) && !known.value.has(entry.entry_id),
  );
  if (fresh.length > 0) {
    const appended = await appendCatalog(catalog, fresh, PUBLISH);
    if (!appended.ok) return appended;
  }
  return ok({
    ...projectInvention(ledger),
    published: fresh.length,
    ...(changed.length > 0 && { limitations: [changedNote(changed)] }),
  });
};

/** Search a catalog; the result carries no ledger, so the service adapts it. */
export const searchInCatalog = async (
  context: InventionServiceContext,
  request: SearchInventionCatalogInput,
): Promise<Result<InventionCatalogSearchResult, AnalysisError>> => {
  const { readCatalog } = context.store;
  if (readCatalog === undefined)
    return err(noCatalog(SEARCH, "This store keeps no catalog."));
  const entries = await readCatalog(request.catalog, SEARCH);
  if (!entries.ok) return entries;
  return ok({
    catalog_matches: searchCatalog(entries.value, request.query, request.limit),
  });
};
