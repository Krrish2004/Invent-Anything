import type { InventionLedger } from "./inventionLedger.js";
import { buildFrontier, nextInventionAction } from "./inventionNextAction.js";
import { inventionPhase, inventionProgress } from "./inventionProgress.js";
import type { InventionResult } from "./inventionResults.js";
import { sizeAdvice } from "./inventionSizeAdvice.js";
import { inventionStatuses } from "./inventionStatus.js";
import { inventionVerdict } from "./inventionVerdict.js";

export {
  inventionRow,
  inventionRows,
  inventionDetail,
} from "./inventionRows.js";

const READY_TO_BUILD_LIMIT = 32;

type InventionExtras = Pick<
  InventionResult,
  "node" | "build" | "rows" | "detail" | "modified_nodes"
> & { readonly stale?: ReadonlySet<string> };

/** The one result shape of every invention tool: status of the ledger plus any extras given. */
export const projectInvention = (
  ledger: InventionLedger,
  extras: InventionExtras = {},
): InventionResult => {
  const statuses = inventionStatuses(ledger, extras.stale);
  const advice =
    extras.node === undefined
      ? []
      : sizeAdvice(ledger, statuses, extras.node.node_id);
  return {
    name: ledger.name,
    revision: ledger.revision,
    phase: inventionPhase(ledger, statuses),
    progress: inventionProgress(ledger, statuses),
    next: nextInventionAction(ledger, statuses),
    ready_to_build: buildFrontier(ledger, statuses).slice(
      0,
      READY_TO_BUILD_LIMIT,
    ),
    verdict: inventionVerdict(ledger, statuses),
    ...(advice.length > 0 && { advice }),
    ...(extras.node !== undefined && { node: extras.node }),
    ...(extras.build !== undefined && { build: extras.build }),
    ...(extras.rows !== undefined && { rows: extras.rows }),
    ...(extras.detail !== undefined && { detail: extras.detail }),
    ...(extras.modified_nodes !== undefined && {
      modified_nodes: extras.modified_nodes,
    }),
  };
};
