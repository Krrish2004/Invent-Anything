import {
  newFilesSince,
  ownedFiles,
  scopeToPlanned,
  unownedCreated,
} from "../../domain/invention/inventionAttemptFiles.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { noteRemoval } from "./InventionDispatchSupport.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "dispatch_invention";

/** Follows the files a leaf's builder attempts create, so a failed leaf can be cleaned up. */
export interface AttemptFiles {
  /** Do not hand intervening edits to another builder or adopt them as its output. */
  readonly canRetry: () => Promise<boolean>;
  /** List the workspace after an attempt and note the files that did not exist before it. */
  readonly afterAttempt: () => Promise<void>;
  /**
   * Remove only new paths attributable to the failed plan. Report unclaimed paths separately.
   */
  readonly clean: (
    nodeId: string,
    lastLog: { readonly text: string | undefined; readonly attempt: number },
  ) => Promise<CleanResult>;
}

/** What a cleanup removed and what it left alone. */
export interface CleanResult {
  readonly removed: string[];
  readonly unattributed: string[];
}

/** The outcome fields for a cleanup, each only when it has paths. */
export const cleanupFields = (result: CleanResult) => ({
  ...(result.removed.length > 0 && { removed: result.removed }),
  ...(result.unattributed.length > 0 && {
    unattributed: result.unattributed,
  }),
});

const nothing: CleanResult = { removed: [], unattributed: [] };

const none: AttemptFiles = {
  canRetry: async () => true,
  afterAttempt: async () => undefined,
  clean: async () => nothing,
};

/** Match both path and contents. A missing measurement grants no removal authority. */
export const digestsOf = async (
  context: InventionServiceContext,
  workspace: string,
  paths: readonly string[],
  operation = OPERATION,
): Promise<ReadonlyMap<string, string>> => {
  if (paths.length === 0) return new Map();
  const files = await context.probe.measure(workspace, paths, operation);
  if (!files.ok) return new Map();
  return new Map(files.value.map((file) => [file.path, file.sha256]));
};

/**
 * Compare the last listing with the original baseline, including across retries.
 * Use the current ledger to protect other owners even in a single-leaf dispatch.
 */
export const trackAttemptFiles = async (
  context: InventionServiceContext,
  job: {
    readonly workspace: string;
    readonly builder: { readonly concurrency: number };
    /** Files the other leaves in the batch plan. */
    readonly rivals?: readonly string[];
  },
  own: readonly string[],
  command?: readonly string[],
): Promise<AttemptFiles> => {
  const scope = {
    workspace: job.workspace,
    own,
    rivals: job.rivals ?? [],
    ...(command !== undefined && { command }),
  };
  const { listFiles, removeFiles } = context.probe;
  if (listFiles === undefined) return none;
  const first = await listFiles(scope.workspace, OPERATION);
  if (!first.ok) return none;
  let planned: ReturnType<typeof scopeToPlanned> = {
    removable: [],
    unattributed: [],
  };
  let expected: ReadonlyMap<string, string> = new Map();
  const refresh = async () => {
    const listed = await listFiles(scope.workspace, OPERATION);
    if (!listed.ok) return false;
    planned = scopeToPlanned(newFilesSince(first.value, listed.value), scope);
    return true;
  };
  return {
    canRetry: async () => {
      if (!(await refresh())) return false;
      const now = await digestsOf(context, scope.workspace, planned.removable);
      return (
        now.size === expected.size &&
        planned.removable.every(
          (path) => expected.has(path) && now.get(path) === expected.get(path),
        )
      );
    },
    afterAttempt: async () => {
      expected = (await refresh())
        ? await digestsOf(context, scope.workspace, planned.removable)
        : new Map();
    },
    clean: async (nodeId, lastLog) => {
      const loaded = await loadInventionLedger(
        context.store,
        scope.workspace,
        OPERATION,
      );
      const owned = loaded.ok
        ? ownedFiles(loaded.value, nodeId)
        : new Set<string>();
      const candidates = unownedCreated(planned.removable, owned);
      const current = loaded.ok
        ? await digestsOf(context, scope.workspace, candidates)
        : new Map<string, string>();
      const unattributed = unownedCreated(planned.unattributed, owned);
      const removable = candidates.filter((path) => {
        if (expected.has(path) && expected.get(path) === current.get(path))
          return true;
        unattributed.push(path);
        return false;
      });
      unattributed.sort();
      const removed =
        removable.length === 0
          ? undefined
          : await removeFiles?.(scope.workspace, removable, OPERATION);
      const paths = removed?.ok === true ? [...removed.value] : [];
      if (paths.length === 0 && unattributed.length === 0) return nothing;
      await noteRemoval(
        context,
        { workspace: scope.workspace, node_id: nodeId },
        { ...lastLog, removed: paths, unattributed },
      );
      return { removed: paths, unattributed };
    },
  };
};
