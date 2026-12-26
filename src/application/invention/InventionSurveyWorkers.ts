import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { err, type Result } from "../../domain/result.js";
import type { InventionSandbox } from "./InventionBuildChanges.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";

/**
 * Run the items through the workers, each pulling the next item when it is free.
 * Results sit at their item's index. A failed result stops new items from starting;
 * a thrown error waits for the running items, then rethrows.
 */
export const runPool = async <T, R>(
  items: readonly T[],
  workers: readonly ((item: T, index: number) => Promise<R>)[],
  failed: (result: R) => boolean,
): Promise<(R | undefined)[]> => {
  const results: (R | undefined)[] = items.map(() => undefined);
  let next = 0;
  let halted = false;
  let thrown: { readonly error: unknown } | undefined;
  await Promise.all(
    workers.map(async (work) => {
      while (!halted && next < items.length) {
        const index = next++;
        try {
          const result = await work(items[index] as T, index);
          results[index] = result;
          if (failed(result)) halted = true;
        } catch (error) {
          halted = true;
          thrown ??= { error };
        }
      }
    }),
  );
  if (thrown !== undefined) throw thrown.error;
  return results;
};

/**
 * Give `use` one root per worker: the workspace itself, or with `isolate` one sandbox copy each,
 * all disposed afterward even when `use` fails or throws.
 */
export const withRoots = async <T>(
  probe: InventionBuildProbe,
  scope: {
    readonly workspace: string;
    readonly operation: string;
    readonly isolate: boolean;
    readonly count: number;
  },
  use: (roots: readonly string[]) => Promise<Result<T, AnalysisError>>,
): Promise<Result<T, AnalysisError>> => {
  const { workspace, operation, isolate, count } = scope;
  if (!isolate || probe.sandbox === undefined) return use([workspace]);
  const boxes: InventionSandbox[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const box = await probe.sandbox.call(probe, workspace, operation);
      if (!box.ok) return err(box.error);
      boxes.push(box.value);
    }
    return await use(boxes.map((box) => box.root));
  } finally {
    await Promise.allSettled(boxes.map((box) => box.dispose()));
  }
};
