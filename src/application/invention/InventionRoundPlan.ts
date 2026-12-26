import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const OPERATION = "reverify_invention";

/** Most leaves one batched round takes: one test process runs them all. */
export const BATCH_ROUND_LEAVES = 24;

/** True when the workspace runner batches rounds, so a round may take {@link BATCH_ROUND_LEAVES}. */
export const batchesRounds = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<boolean> => {
  const config = await context.store.readConfig?.(workspace, OPERATION);
  return config?.ok === true && config.value.test_runner?.batch !== undefined;
};

/** Run the task over the items, at most `size` at a time; results keep the items' order. */
export const inPool = async <T, R>(
  items: readonly T[],
  size: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += Math.max(1, size))
    results.push(
      ...(await Promise.all(
        items.slice(start, start + Math.max(1, size)).map(task),
      )),
    );
  return results;
};
