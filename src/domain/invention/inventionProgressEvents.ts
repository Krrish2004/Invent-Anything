/** One progress event of a long invention operation, printed as a JSON line with --progress. */
export interface InventionProgressEvent {
  readonly at: string;
  readonly operation: string;
  readonly event: string;
  readonly node_id?: string;
  readonly done: number;
  readonly total: number;
}

/** A progress event stamped now. */
export const progressEvent = (
  operation: string,
  event: string,
  counts: {
    readonly done: number;
    readonly total: number;
    readonly node_id?: string;
  },
  now: () => Date = () => new Date(),
): InventionProgressEvent => ({
  at: now().toISOString(),
  operation,
  event,
  ...(counts.node_id !== undefined && { node_id: counts.node_id }),
  done: counts.done,
  total: counts.total,
});
