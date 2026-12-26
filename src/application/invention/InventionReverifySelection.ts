import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok, type Result } from "../../domain/result.js";
import { changedLeafIds } from "./InventionChangedLeaves.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const OPERATION = "reverify_invention";

/** The nodes a reverify call is limited to: `node_ids` united with the leaves changed since `changed_since`; undefined when neither is given. */
export const reverifySelection = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  request: {
    readonly workspace: string;
    readonly node_ids?: readonly string[] | undefined;
    readonly changed_since?: string | undefined;
  },
): Promise<Result<ReadonlySet<string> | undefined, AnalysisError>> => {
  const { node_ids: named, changed_since: ref } = request;
  if (named === undefined && ref === undefined) return ok(undefined);
  const picked = new Set<string>();
  for (const id of named ?? []) {
    if (ledger.nodes[id] === undefined)
      return err(
        new AnalysisInputError(
          OPERATION,
          { userMessage: `Node ${id} does not exist.` },
          [{ path: ["node_ids"], reason: "invalid_value" }],
        ),
      );
    picked.add(id);
  }
  if (ref === undefined) return ok(picked);
  const changed = await changedLeafIds(context.probe, ledger, {
    workspace: request.workspace,
    ref,
    operation: OPERATION,
  });
  if (!changed.ok) return changed;
  for (const id of changed.value) picked.add(id);
  return ok(picked);
};
