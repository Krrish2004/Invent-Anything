import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { upstreamClosure } from "../../domain/invention/inventionBuildAdmission.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionReverifyRequests.js";
import { ok, type Result } from "../../domain/result.js";
import type { z } from "zod";
import { undoAttempt } from "./InventionAttemptCleanup.js";
import type { RepairState } from "./InventionRepairLeaf.js";
import { parseInventionRequest } from "./InventionServiceSupport.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "repair_invention";

type ReverifyInventionInput = z.output<typeof reverifyInventionInputSchema>;

/**
 * The reverify request of a repair: the failing node's closure and the node itself, joined after
 * the parse as dispatchGlue does, because the schema caps the list at 256 and a tree can hold more.
 */
export const rebuildRequest = (
  state: RepairState,
  ledger: InventionLedger,
): Result<ReverifyInventionInput, AnalysisError> => {
  const base = parseInventionRequest(
    reverifyInventionInputSchema,
    {
      workspace: state.target.workspace,
      keep_going: false,
      limit: 500,
      timeout_ms: state.target.timeout_ms,
    },
    OPERATION,
  );
  if (!base.ok) return base;
  const { node_id } = state.target;
  return ok({
    ...base.value,
    node_ids: [...upstreamClosure(ledger, node_id), node_id],
  });
};

/** What the clean-up put back and removed, and what it could not do. */
export interface Cleaned {
  readonly restored: readonly string[];
  readonly removed: readonly string[];
  readonly problems: readonly string[];
}

/** Rebuild only when rollback changed files, using the current ledger's closure. */
export const cleanUpRepair = async (state: RepairState): Promise<Cleaned> => {
  const { current, restored, removed, problems } = await undoAttempt(state);
  if (current !== undefined && (restored.length > 0 || removed.length > 0)) {
    const request = rebuildRequest(state, current);
    if (!request.ok) problems.push(messageOf(request.error));
    else {
      const rebuilt = await state.ports.reverify(
        state.context,
        request.value,
        state.run.signal,
      );
      if (!rebuilt.ok)
        problems.push(
          `IA could not rebuild after the clean-up: ${messageOf(rebuilt.error)}`,
        );
    }
  }
  return { restored, removed, problems };
};
