import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisOutputError } from "../../domain/analysisErrorCore.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  violationError,
  type InventionLedgerStore,
  type WorkspaceQueue,
} from "./InventionServiceSupport.js";

/** What every invention workflow needs: the store, the build probe and the queue. */
export interface InventionServiceContext {
  readonly store: InventionLedgerStore;
  readonly probe: InventionBuildProbe;
  readonly queue: WorkspaceQueue;
  /** Receives progress events of long operations (adopt, reverify, survey, dispatch), when set. */
  readonly progress?: (event: InventionProgressEvent) => void;
}

/** The tool operation and workspace one request runs against. */
export interface InventionScope {
  readonly operation: string;
  readonly workspace: string;
  readonly expectedRevision?: number;
}

/** The scope of a request, carrying its expected revision only when given. */
export const scopeOf = (
  operation: string,
  request: { readonly workspace: string; readonly expected_revision?: number },
): InventionScope => ({
  operation,
  workspace: request.workspace,
  ...(request.expected_revision === undefined
    ? {}
    : { expectedRevision: request.expected_revision }),
});

type EventCommand = InventionEvent["command"];

/** One accepted command and the ledger revision it produced. */
export interface CommitEntry {
  readonly revision: number;
  readonly command: EventCommand;
}

/** The event form of a command; a regroup's knowledge becomes the request's flat fields. */
export const eventCommand = (command: InventionCommand): EventCommand => {
  if (command.kind === "decide" && command.decision.kind === "regroup") {
    const { knowledge, ...rest } = command.decision;
    return { ...command, decision: { ...rest, ...knowledge } };
  }
  return command as EventCommand;
};

/** Refuse a call whose expected revision differs from the loaded ledger's. */
export const checkRevision = (
  scope: InventionScope,
  ledger: InventionLedger,
): Result<null, AnalysisError> => {
  const { expectedRevision: expected, operation } = scope;
  if (expected === undefined || expected === ledger.revision) return ok(null);
  const message = `The ledger is at revision ${ledger.revision}, not ${expected}; inspect it and retry.`;
  return err(
    violationError(operation, {
      rule: "stale_revision",
      node_id: "1",
      message,
    }),
  );
};

/** Append one event per committed command when the store keeps an event log. */
export const logEntries = async (
  context: InventionServiceContext,
  scope: InventionScope,
  entries: readonly CommitEntry[],
): Promise<Result<null, AnalysisError>> => {
  const { appendEvent } = context.store;
  if (appendEvent === undefined) return ok(null);
  for (const { revision, command } of entries) {
    const at = new Date().toISOString();
    const event = { revision, at, operation: scope.operation, command };
    const appended = await appendEvent.call(
      context.store,
      scope.workspace,
      event,
      scope.operation,
    );
    if (!appended.ok)
      return err(
        new AnalysisOutputError(scope.operation, "event log append failed", {
          cause: appended.error,
          userMessage: `The ledger was saved at revision ${revision}, but its event was not recorded: ${appended.error.userMessage ?? appended.error.message}`,
        }),
      );
  }
  return ok(null);
};
