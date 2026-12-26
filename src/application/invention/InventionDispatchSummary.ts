import {
  leafSpends,
  reviewNotes,
} from "../../domain/invention/inventionLeafReview.js";
import { stalledNotes } from "../../domain/invention/inventionRunFault.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import { notStartedLimitation } from "./InventionRunStart.js";

/** Every file removed across the dispatched leaves, sorted. */
const removedOf = (entries: readonly LeafOutcome[]): string[] =>
  [...new Set(entries.flatMap((entry) => entry.removed ?? []))].sort();

/** Start and run faults, followed by the review limitations of recorded leaves. */
export const dispatchLimitationsOf = (
  entries: readonly LeafOutcome[],
): string[] => [
  ...entries
    .filter((entry) => entry.not_started === true)
    .map((entry) =>
      notStartedLimitation("builder", entry.node_id, entry.reason),
    ),
  ...stalledNotes(entries),
  ...reviewNotes(entries),
];

/** The spend and removed files across the dispatched leaves, each only when there is any. */
export const dispatchTotalsOf = (entries: readonly LeafOutcome[]) => {
  const removed = removedOf(entries);
  const spends = entries.flatMap(leafSpends);
  return {
    ...(spends.some((spend) => spend !== undefined) && {
      spend: addSpend(...spends),
    }),
    ...(removed.length > 0 && { removed }),
  };
};
