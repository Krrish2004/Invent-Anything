import { findNode } from "../../domain/invention/inventionModel.js";
import { repairBrief } from "../../domain/invention/inventionRepairBrief.js";
import type { RepairTarget } from "../../domain/invention/inventionRepairRequests.js";
import { readyToBuild } from "./InventionArchitectureGate.js";
import { attemptBrief } from "./InventionAttemptSnapshot.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import type {
  RepairPorts,
  RepairRunOptions,
  RepairState,
} from "./InventionRepairLeaf.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "repair_invention";

/** What step 1 gives the loop: the shared state and the brief the builder gets. */
export interface RepairPrepared {
  readonly state: RepairState;
  readonly text: string;
  readonly writeBrief: NonNullable<InventionLedgerStore["writeBrief"]>;
}

/** Both capture and rollback are limited to the files named by this repair. */
export const repairPaths = (target: RepairTarget): string[] => {
  const listed = target.suspects.flatMap((suspect) => [
    ...suspect.files,
    ...suspect.test_files,
  ]);
  return [...new Set([...listed, ...target.test_files])];
};

/**
 * What must hold before a builder is paid: the ledger holds the node, the target lists a suspect,
 * and IA can snapshot the files and write the brief. Gives the prepared repair, or the reason
 * there is none. Snapshot A holds the failing node's tests and every suspect's files and test
 * files; a stale cost of the node is dropped.
 */
export const prepareRepair = async (
  context: HardenContext,
  target: RepairTarget,
  run: RepairRunOptions,
  ports: RepairPorts,
): Promise<RepairPrepared | string> => {
  const { store, probe } = context;
  const { workspace, node_id: id } = target;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return messageOf(loaded.error);
  const architecture = await readyToBuild(
    store,
    workspace,
    loaded.value,
    OPERATION,
  );
  if (!architecture.ok) return messageOf(architecture.error);
  const found = findNode(loaded.value, id);
  if (!found.ok) return found.error.message;
  const { snapshotFiles } = probe;
  if (snapshotFiles === undefined)
    return "This IA cannot snapshot files, so it cannot put a leaf back after a builder changed it.";
  const { writeBrief } = store;
  if (writeBrief === undefined) return "This IA cannot write a builder brief.";
  if (target.suspects.length === 0)
    return `Node ${id} has no suspect leaf, so a builder has nothing to change; name the leaves it may change.`;
  const snapshot = await snapshotFiles(
    workspace,
    repairPaths(target),
    OPERATION,
  );
  if (!snapshot.ok) return messageOf(snapshot.error);
  const before = await probe.listFiles?.(workspace, OPERATION);
  // A cost file that an earlier run left behind is not the cost of this one.
  await store.takeRunCost?.(workspace, id, OPERATION);
  return {
    state: {
      context,
      target,
      run,
      ports,
      snapshot: snapshot.value,
      before: before?.ok === true ? before.value : undefined,
      original: loaded.value,
    },
    text: repairBrief(target, found.value),
    writeBrief: attemptBrief(snapshot.value, writeBrief),
  };
};
