import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { ok, type Result } from "../../domain/result.js";
import { reopenFailed } from "./InventionInventReplan.js";
import { note, type Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** Reopen this round's failed planned leaves so the next round replans them; returns nodes reopened. */
export const replanFailed = async (
  context: InventionServiceContext,
  workspace: string,
  tally: Tally,
  since: number,
): Promise<Result<number, AnalysisError>> => {
  if (tally.cancelled) return ok(0);
  const planned = new Set(
    tally.planned.filter((p) => p.decided !== null).map((p) => p.node_id),
  );
  const result = await reopenFailed(
    context,
    workspace,
    tally.dispatched.slice(since).filter((entry) => entry.glue !== true),
    { planned, replans: tally.replans },
  );
  if (!result.ok) return result;
  for (const [id, why] of result.value.refused)
    note(
      tally.refusals,
      id,
      `${tally.refusals.get(id) ?? "build failed"}; IA could not reopen it to replan: ${why}`,
    );
  const { reopened } = result.value;
  if (reopened > 0)
    context.progress?.(
      progressEvent("invent", "replanning", {
        done: reopened,
        total: planned.size,
      }),
    );
  return ok(reopened);
};
