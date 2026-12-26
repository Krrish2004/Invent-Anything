import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { analysisInputErrorFromIssues } from "../../domain/inputIssueProjection.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import { err, ok, type Result } from "../../domain/result.js";

export type {
  InventionLedgerStore,
  InventionWorkspaceConfig,
} from "./InventionStorePorts.js";
import type { InventionLedgerStore } from "./InventionStorePorts.js";

/** Parse a raw request with its schema, turning failures into caller input errors. */
export const parseInventionRequest = <Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
  operation: string,
): Result<z.output<Schema>, AnalysisError> => {
  const parsed = schema.safeParse(input);
  return parsed.success
    ? ok(parsed.data)
    : err(analysisInputErrorFromIssues(operation, parsed.error.issues, input));
};

/** Parse a raw request, then run the operation on it; parse failures come back as input errors. */
export const handleInventionRequest = async <S extends z.ZodType, R>(
  operation: string,
  schema: S,
  input: unknown,
  run: (request: z.output<S>) => Promise<Result<R, AnalysisError>>,
): Promise<Result<R, AnalysisError>> => {
  const parsed = parseInventionRequest(schema, input, operation);
  return parsed.ok ? run(parsed.value) : parsed;
};

/** Map a rule violation to a caller input error naming the node. */
export const violationError = (
  operation: string,
  violation: InventionViolation,
): AnalysisInputError =>
  new AnalysisInputError(
    operation,
    { userMessage: violation.message, conformsToInputContract: true },
    [
      {
        path: ["node_id"],
        reason: "invalid_value",
        observed: { rule: violation.rule, node_id: violation.node_id },
      },
    ],
  );

/** Read the workspace's ledger, refusing when no invention was started. */
export const loadInventionLedger = async (
  store: InventionLedgerStore,
  workspace: string,
  operation: string,
): Promise<Result<InventionLedger, AnalysisError>> => {
  const loaded = await store.read(workspace, operation);
  if (!loaded.ok) return loaded;
  if (loaded.value !== null) return ok(loaded.value);
  return err(
    new AnalysisInputError(
      operation,
      {
        userMessage:
          "This workspace has no invention yet. Call start_invention first.",
        conformsToInputContract: true,
      },
      [{ path: ["workspace"], reason: "invalid_value" }],
    ),
  );
};

/** Runs tasks of one workspace one at a time, in arrival order. */
export class WorkspaceQueue {
  readonly #tails = new Map<string, Promise<unknown>>();

  /** Run the task after earlier tasks of the workspace settle, even if they failed. */
  run<T>(workspace: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(workspace) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail: Promise<unknown> = result.then(
      () => undefined,
      () => undefined,
    );
    this.#tails.set(workspace, tail);
    void tail.then(() => {
      if (this.#tails.get(workspace) === tail) this.#tails.delete(workspace);
    });
    return result;
  }
}

/** Run the task alone for its workspace: queued in-process, then under the store lock when it has one. */
export const exclusive = <T>(
  store: InventionLedgerStore,
  queue: WorkspaceQueue,
  scope: { readonly workspace: string; readonly operation: string },
  task: () => Promise<Result<T, AnalysisError>>,
): Promise<Result<T, AnalysisError>> =>
  queue.run(scope.workspace, () =>
    store.lock ? store.lock(scope.workspace, scope.operation, task) : task(),
  );
