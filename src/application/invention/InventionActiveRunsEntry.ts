import {
  progressEvent,
  type InventionProgressEvent,
} from "../../domain/invention/inventionProgressEvents.js";
import { ownerAgent } from "../../domain/invention/inventionRunOwners.js";
import {
  recoverInterrupted,
  type InventionActiveRunPorts,
  type RecoveryContext,
} from "./InventionActiveRuns.js";

/** The progress event `recovered`, which carries the sentence of what a recovery did. */
interface RecoveredEvent extends InventionProgressEvent {
  readonly note: string;
}

/** Slots this process has handed to dispatched leaves, so that each claim it makes has its own agent name. */
let slots = 0;

/**
 * Recover at the entry of a call that starts work. What was done goes out as the progress event
 * `recovered`, with the sentence in `note`, and never as a limitation: `ia invent` exits 1 on a
 * limitation, and a recovery is no fault of the call that made it. It never fails the call, and
 * it must not be called inside an `exclusive` task.
 */
export const recoverAtEntry = async (
  context: RecoveryContext,
  workspace: string,
  operation: string,
): Promise<void> => {
  const note = await recoverInterrupted(context, workspace, operation);
  if (note === undefined) return;
  const event: RecoveredEvent = {
    ...progressEvent(operation, "recovered", { done: 0, total: 0 }),
    note,
  };
  try {
    context.progress?.(event);
  } catch {
    // A reader of progress that fails changes nothing.
  }
};

/**
 * The agent name the next dispatched leaf is claimed under: this process and a slot no other leaf
 * of it has, so two calls in one process never hold one leaf as the same agent. Without the owner
 * port, or when it fails, it is the old `ia-dispatch-<index + 1>`, which names no owner.
 */
export const dispatchAgent = async (
  probe: InventionActiveRunPorts,
  index: number,
): Promise<string> => {
  try {
    const owner = await probe.processOwner?.();
    if (owner === undefined) return `ia-dispatch-${index + 1}`;
    slots += 1;
    return ownerAgent(owner, slots);
  } catch {
    return `ia-dispatch-${index + 1}`;
  }
};
