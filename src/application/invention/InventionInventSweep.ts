import {
  ownedFiles,
  unownedCreated,
} from "../../domain/invention/inventionAttemptFiles.js";
import { digestsOf } from "./InventionDispatchClean.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import type { Replans } from "./InventionInventReplan.js";

const OPERATION = "invent";

const normal = (path: string): string => path.replace(/^(?:\.\/)+/u, "");

/**
 * Dispatch leaves recorded build files in place. Only the failed build's measured
 * contents can be swept after reopening. A plan alone says nothing about who wrote a file.
 */
export const rememberSuperseded = async (
  context: InventionServiceContext,
  workspace: string,
  replans: Replans,
  entry: Pick<LeafOutcome, "node_id" | "removed" | "unattributed">,
): Promise<void> => {
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return;
  const { node_id: nodeId, removed = [], unattributed = [] } = entry;
  const build = loaded.value.nodes[nodeId]?.build;
  if (build?.passed !== false) return;
  // A removed path that reappears is a new file. Dispatch's unknowns stay unknown.
  const keep = new Set([...removed, ...unattributed]);
  const files = new Map<string, string>();
  for (const file of [...build.files, ...build.test_files]) {
    const path = normal(file.path);
    if (!keep.has(path)) files.set(path, file.sha256);
  }
  replans.superseded = new Map(replans.superseded).set(nodeId, files);
};

/** The workspace's files before invent's first attempt; sweeping is off without them. */
export const baselineOf = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<ReadonlySet<string> | undefined> => {
  const listed = await context.probe.listFiles?.(workspace, OPERATION);
  return listed?.ok === true ? new Set(listed.value.map(normal)) : undefined;
};

/**
 * After a planning round: for each reopened leaf that has a new buildable decision, remove the files
 * its earlier attempts wrote that the new decision does not plan, no other node owns, and the
 * workspace did not have before invent. Returns the paths removed (also kept in `replans.removed`).
 */
export const sweepSuperseded = async (
  context: InventionServiceContext,
  workspace: string,
  replans: Replans,
): Promise<readonly string[]> => {
  const { baseline, superseded } = replans;
  const { listFiles, removeFiles } = context.probe;
  if (
    baseline === undefined ||
    superseded === undefined ||
    superseded.size === 0 ||
    listFiles === undefined ||
    removeFiles === undefined
  )
    return [];
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  const listed = await listFiles(workspace, OPERATION);
  if (!loaded.ok || !listed.ok) return [];
  const present = new Set(listed.value.map(normal));
  const candidates = new Map<string, string>();
  const pending = new Map(superseded);
  for (const [nodeId, old] of superseded) {
    if (loaded.value.nodes[nodeId]?.decision?.kind !== "buildable") continue;
    pending.delete(nodeId);
    for (const [path, digest] of old)
      if (present.has(path) && !baseline.has(path))
        candidates.set(path, digest);
  }
  replans.superseded = pending;
  const pathsToCheck = unownedCreated(
    [...candidates.keys()],
    ownedFiles(loaded.value),
  );
  const current = await digestsOf(context, workspace, pathsToCheck, OPERATION);
  const doomed = pathsToCheck.filter(
    (path) => current.get(path) === candidates.get(path),
  );
  if (doomed.length === 0) return [];
  const removed = await removeFiles(workspace, doomed, OPERATION);
  const paths = removed.ok ? [...removed.value] : [];
  replans.removed = [...(replans.removed ?? []), ...paths];
  return paths;
};
