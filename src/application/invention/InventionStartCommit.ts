import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { StartInventionInput } from "../../domain/invention/inventionStartRequests.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  commitLedger,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { exclusive } from "./InventionServiceSupport.js";

const OPERATION = "start_invention";

const alreadyStarted = (name: string): AnalysisInputError =>
  new AnalysisInputError(
    OPERATION,
    {
      userMessage: `This workspace already holds the invention "${name}". Inspect it with inspect_invention or choose another workspace.`,
      conformsToInputContract: true,
    },
    [{ path: ["workspace"], reason: "invalid_value" }],
  );

const withBaseCommit = async (
  context: InventionServiceContext,
  workspace: string,
  ledger: InventionLedger,
): Promise<Result<InventionLedger, AnalysisError>> => {
  const { baseCommit } = context.probe;
  if (baseCommit === undefined) return ok(ledger);
  const found = await baseCommit.call(context.probe, workspace, OPERATION);
  if (!found.ok) return found;
  return ok(
    found.value === null ? ledger : { ...ledger, base_commit: found.value },
  );
};

/** Start an invention in a workspace that has none, recording its base commit and a start event. */
export const startInWorkspace = (
  context: InventionServiceContext,
  request: Readonly<StartInventionInput>,
): Promise<Result<InventionResult, AnalysisError>> => {
  const { workspace, name, goal, architecture_first } = request;
  const scope = { operation: OPERATION, workspace };
  return exclusive(context.store, context.queue, scope, async () => {
    const existing = await context.store.read(workspace, OPERATION);
    if (!existing.ok) return existing;
    if (existing.value !== null)
      return err(alreadyStarted(existing.value.name));
    const ledger = await withBaseCommit(
      context,
      workspace,
      startInvention(name, goal, architecture_first),
    );
    if (!ledger.ok) return ledger;
    const { architecture_first: architectureFirst, base_commit } = ledger.value;
    const command = {
      kind: "start" as const,
      name,
      goal,
      ...(architectureFirst === undefined
        ? {}
        : { architecture_first: architectureFirst }),
      ...(base_commit === undefined ? {} : { base_commit }),
    };
    const entry = { revision: ledger.value.revision, command };
    return commitLedger(context, scope, ledger.value, {
      node_id: "1",
      entries: [entry],
    });
  });
};
