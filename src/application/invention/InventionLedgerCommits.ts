import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  inventionLedgerSchema,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import {
  applyInventionCommand,
  commandNodeId,
  type InventionCommand,
} from "../../domain/invention/inventionMethod.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import {
  inventionRow,
  projectInvention,
} from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  checkRevision,
  eventCommand,
  logEntries,
  type CommitEntry,
  type InventionScope,
  type InventionServiceContext,
} from "./InventionEventEntries.js";
import {
  exclusive,
  loadInventionLedger,
  violationError,
} from "./InventionServiceSupport.js";

export type {
  CommitEntry,
  InventionScope,
  InventionServiceContext,
} from "./InventionEventEntries.js";
export { checkRevision, scopeOf } from "./InventionEventEntries.js";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;
type Build = InventionResult["build"];

/** Write the ledger and project it with the changed node's row. */
export const commitLedger = async (
  context: InventionServiceContext,
  scope: InventionScope,
  ledger: InventionLedger,
  change: {
    readonly node_id: string;
    readonly build?: Build;
    readonly entries?: readonly CommitEntry[];
  },
): Outcome => {
  // A change that breaks the ledger schema is refused before anything is written or logged.
  const checked = inventionLedgerSchema.safeParse(ledger);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return err(
      new AnalysisInputError(scope.operation, {
        userMessage: `The change would leave the ledger invalid at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}. Nothing was written.`,
      }),
    );
  }
  const written = await context.store.write(
    scope.workspace,
    ledger,
    scope.operation,
  );
  if (!written.ok) return written;
  const logged = await logEntries(context, scope, change.entries ?? []);
  if (!logged.ok) return logged;
  const node = inventionRow(ledger, inventionStatuses(ledger), change.node_id);
  const build = withInterfaceId(ledger, change.node_id, change.build);
  return ok(projectInvention(ledger, { node, ...(build && { build }) }));
};

/** A passing build report carries the interface id its committed build recorded. */
const withInterfaceId = (
  ledger: InventionLedger,
  nodeId: string,
  build: Build,
): Build => {
  const recorded = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]?.build?.interface_id
    : undefined;
  return build?.passed === true && recorded !== undefined
    ? { ...build, interface_id: recorded }
    : build;
};

/** Apply a command to a ledger and commit it, writing nothing on a violation. */
export const applyAndCommit = async (
  context: InventionServiceContext,
  scope: InventionScope,
  change: {
    readonly ledger: InventionLedger;
    readonly command: InventionCommand;
    readonly build?: Build;
  },
): Outcome => {
  const applied = applyInventionCommand(change.ledger, change.command);
  if (!applied.ok) return err(violationError(scope.operation, applied.error));
  const node_id = commandNodeId(change.command);
  const { build } = change;
  const entry = {
    revision: applied.value.revision,
    command: eventCommand(change.command),
  };
  return commitLedger(context, scope, applied.value, {
    node_id,
    ...(build && { build }),
    entries: [entry],
  });
};

/** Write a ledger produced by several commands and log one event per command. */
export const commitCommands = (
  context: InventionServiceContext,
  scope: InventionScope,
  ledger: InventionLedger,
  commands: readonly InventionCommand[],
): Outcome => {
  const first = ledger.revision - commands.length + 1;
  const entries = commands.map((command, index) => ({
    revision: first + index,
    command: eventCommand(command),
  }));
  const last = commands.at(-1);
  const node_id = last === undefined ? "1" : commandNodeId(last);
  return commitLedger(context, scope, ledger, { node_id, entries });
};

/** A check of a new command against the current ledger, run before the command is applied. */
export type CommandGuard = (
  ledger: InventionLedger,
) => Result<null, InventionViolation>;

/**
 * Load the workspace's ledger inside the exclusive section and apply one command. `guard`, when
 * given, checks a new decision first (event replay never passes one, so old ledgers keep loading).
 */
export const changeInWorkspace = (
  context: InventionServiceContext,
  scope: InventionScope,
  command: InventionCommand,
  guard?: CommandGuard,
): Outcome =>
  exclusive(context.store, context.queue, scope, async () => {
    const loaded = await loadInventionLedger(
      context.store,
      scope.workspace,
      scope.operation,
    );
    if (!loaded.ok) return loaded;
    const fresh = checkRevision(scope, loaded.value);
    if (!fresh.ok) return fresh;
    const guarded = guard?.(loaded.value);
    if (guarded !== undefined && !guarded.ok)
      return err(violationError(scope.operation, guarded.error));
    return applyAndCommit(context, scope, { ledger: loaded.value, command });
  });
