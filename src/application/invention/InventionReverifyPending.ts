import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { upstreamClosure } from "../../domain/invention/inventionBuildAdmission.js";
import {
  inventionStatuses,
  isUnintegratedSplit,
  upstreamIdsOf,
} from "../../domain/invention/inventionStatus.js";
import { postOrder } from "../../domain/invention/inventionTreeShape.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import { newColocatedTests } from "./InventionColocatedTests.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** The stale set and the post-ordered candidates: stale, ready with a recorded build, or (with `includeUnbuilt`) ready and never built. */
export const pending = async (
  context: InventionServiceContext,
  ledger: InventionLedger,
  workspace: string,
  includeUnbuilt: boolean,
) => {
  const modified = await changedBuildNodes(
    context.probe,
    workspace,
    ledger,
    Object.keys(ledger.nodes),
  );
  // A colocated test that exists but is not in the leaf's build makes the leaf stale.
  const added = await newColocatedTests(context.probe, workspace, ledger);
  const stale = new Set([...modified, ...added.keys()]);
  const statuses = inventionStatuses(ledger, stale);
  const queue = postOrder(ledger.nodes).filter((id) => {
    const node = ledger.nodes[id];
    if (node === undefined || isUnintegratedSplit(node)) return false;
    const status = statuses.get(id);
    if (status === "stale") return true;
    return (
      status === "ready_to_build" && (node.build != null || includeUnbuilt)
    );
  });
  return { stale, queue, statuses };
};

/** Candidates whose upstream is complete and that depend on no other candidate. */
export const ready = (
  ledger: InventionLedger,
  queue: readonly string[],
  statuses: ReadonlyMap<string, string>,
): string[] => {
  const candidates = new Set(queue);
  return queue.filter((id) => {
    const node = ledger.nodes[id];
    return (
      node !== undefined &&
      upstreamIdsOf(node).every((up) => statuses.get(up) === "complete") &&
      !upstreamClosure(ledger, id).some((up) => candidates.has(up))
    );
  });
};
