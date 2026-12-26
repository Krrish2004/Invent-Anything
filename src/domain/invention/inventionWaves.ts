import type { InventionLedger } from "./inventionLedger.js";
import { upstreamIdsOf } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";

/** One set of nodes that can be built or joined in parallel. */
export type InventionWave = {
  wave: number;
  node_ids: string[];
  estimated_loc: number;
};

/** Groups unfinished buildable and split nodes into waves, each depending only on earlier waves. */
export const inventionWaves = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): { waves: InventionWave[]; unschedulable: string[] } => {
  const done = new Set<string>();
  let pending: string[] = [];
  for (const id of preOrder(ledger.nodes)) {
    if (statuses.get(id) === "complete") done.add(id);
    else pending.push(id);
  }
  const waves: InventionWave[] = [];
  for (;;) {
    const ids = pending.filter((id) => {
      const node = ledger.nodes[id];
      const kind = node?.decision?.kind;
      return (
        node !== undefined &&
        (kind === "buildable" || kind === "split") &&
        upstreamIdsOf(node).every((up) => done.has(up))
      );
    });
    if (ids.length === 0) break;
    const estimated_loc = ids.reduce((sum, id) => {
      const decision = ledger.nodes[id]?.decision;
      return (
        sum + (decision?.kind === "buildable" ? decision.estimated_loc : 0)
      );
    }, 0);
    waves.push({ wave: waves.length + 1, node_ids: ids, estimated_loc });
    for (const id of ids) done.add(id);
    const scheduled = new Set(ids);
    pending = pending.filter((id) => !scheduled.has(id));
  }
  return { waves, unschedulable: pending };
};
