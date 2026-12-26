import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionServiceContext } from "./InventionEventEntries.js";

/** A reporter for one operation: `note(event, done, total, node_id?)` sends a progress event when the context listens. */
export const progressFor =
  (context: Pick<InventionServiceContext, "progress">, operation: string) =>
  (event: string, done: number, total: number, node_id?: string): void =>
    context.progress?.(
      progressEvent(operation, event, {
        done,
        total,
        ...(node_id !== undefined && { node_id }),
      }),
    );
