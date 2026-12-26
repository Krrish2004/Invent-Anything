import {
  budgetSpend,
  sumBudgetSpend,
  type BudgetSpend,
} from "../../domain/invention/inventionBudget.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  NESTED_MAX_DEPTH,
  nestedInventions,
  type NestedLeaf,
} from "../../domain/invention/inventionNested.js";
import { nestedPathProblem } from "../../domain/invention/inventionNestedSource.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
// A type-only import back to the entry file: it is erased at build time, so the entry file can
// import the walk below without a runtime cycle.
import type { BudgetContext } from "./InventionBudget.js";
import { linkedPorts } from "./InventionLinkedLedgerPorts.js";

/** The spend of one folder's subtree, and whether this call is the first to count it. */
interface Subtree {
  readonly spend: BudgetSpend;
  readonly counted: boolean;
}

/** The fixed parts of one budget count: how to read, the clock, and what the count collects. */
export interface BudgetWalk {
  readonly context: BudgetContext;
  readonly operation: string;
  readonly at: Date;
  /** The real folders already counted, mapped to the spend of their whole subtree. */
  readonly counted: Map<string, BudgetSpend>;
  /** The folders whose journals or ledgers could not be read, by the path they are written by. */
  readonly unread: Set<string>;
}

/** One nested leaf a count walks into: the folder the leaf is resolved in, the leaf, the path it is written by, and its level below the root. */
interface LeafStep {
  readonly parent: string;
  readonly leaf: NestedLeaf;
  readonly written: string;
  readonly level: number;
}

/** The rows of one folder's journal; undefined, and the folder in unread, when they cannot be read. */
export const rowsOf = async (
  walk: BudgetWalk,
  folder: string,
  written: string,
): Promise<readonly Pick<InventionRunRow, "at" | "usd">[] | undefined> => {
  const { readRunRows } = walk.context.store;
  if (readRunRows === undefined) {
    walk.unread.add(written);
    return undefined;
  }
  const read = await readRunRows(folder, walk.operation);
  if (!read.ok) {
    walk.unread.add(written);
    return undefined;
  }
  if (read.value.skipped?.length) walk.unread.add(written);
  return read.value.rows;
};

/**
 * The spend of one nested leaf's whole subtree: the journal of its folder, then the folders of the
 * nested leaves of its ledger, down to NESTED_MAX_DEPTH levels. The folder comes from
 * `nestedWorkspace` and the ledger from `readLinkedLedger`, which has no side effect; a folder, a
 * journal or a ledger that cannot be read adds the leaf to unread and counts nothing. A folder that
 * does not exist yet, and a folder that holds no ledger, are answers, not failures: they hold no
 * journal or no leaves below, and they are not unread. A real folder already counted is answered
 * from the count, never walked a second time. A leaf whose path cannot hold a nested invention is
 * not counted at all, as every other consumer refuses it before it walks in.
 */
export const subtreeOf = async (
  walk: BudgetWalk,
  step: LeafStep,
): Promise<Subtree | undefined> => {
  const { context, operation, at } = walk;
  const { nestedWorkspace, readLinkedLedger } = linkedPorts(context.probe);
  const { parent, leaf, written, level } = step;
  // Not unread: a leaf that cannot hold a nested invention is an answer, not a read failure.
  if (nestedPathProblem(leaf.path) !== undefined) return undefined;
  if (nestedWorkspace === undefined) {
    walk.unread.add(written);
    return undefined;
  }
  const made = await nestedWorkspace(parent, leaf.path, operation);
  if (!made.ok) {
    walk.unread.add(written);
    return undefined;
  }
  // A nested leaf whose folder is not made yet holds no journal and no ledger; there is nothing
  // to count and nothing wrong, so the folder is not unread.
  if (made.value === null) return undefined;
  const folder = made.value;
  const known = walk.counted.get(folder);
  if (known !== undefined) return { spend: known, counted: false };
  const parts: BudgetSpend[] = [];
  const rows = await rowsOf(walk, folder, written);
  if (rows !== undefined) parts.push(budgetSpend(rows, at));
  let ledger: InventionLedger | undefined;
  if (readLinkedLedger === undefined) walk.unread.add(written);
  else {
    const loaded = await readLinkedLedger(folder, operation);
    // A folder that holds no ledger has no nested leaves below it; its journal above is all it
    // spent, and the read answered, so the folder is not unread.
    if (!loaded.ok) walk.unread.add(written);
    else if (loaded.value !== null) ledger = loaded.value;
  }
  if (ledger !== undefined && level < NESTED_MAX_DEPTH) {
    for (const child of nestedInventions(ledger)) {
      const sub = await subtreeOf(walk, {
        parent: folder,
        leaf: child,
        written: `${written}/${child.path}`,
        level: level + 1,
      });
      if (sub !== undefined && sub.counted) parts.push(sub.spend);
    }
  }
  const spend = sumBudgetSpend(parts);
  walk.counted.set(folder, spend);
  return { spend, counted: true };
};
