import { shareLeft } from "../../domain/invention/inventionBudget.js";
import {
  inventInputSchema,
  type InventInput,
} from "../../domain/invention/inventionInventRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  NESTED_MAX_DEPTH,
  type NestedLeaf,
} from "../../domain/invention/inventionNested.js";
import type { NestedRun } from "../../domain/invention/inventionNestedRuns.js";
import { err, ok, type Result } from "../../domain/result.js";
import { projectBudget } from "./InventionBudget.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { existingSourceOfNode } from "./InventionExistingBuild.js";
import { spentSoFar, type NestedTally } from "./InventionInventSpend.js";
import { budgetReached, note } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  buildNestedChild,
  type NestedRunScope,
} from "./InventionNestedChild.js";
import { cut, messageOf } from "./InventionRunStart.js";

const OPERATION = "invent";
/** The submit request carries a test timeout; a pin runs no test. */
const PIN_TIMEOUT_MS = 300_000;
const NO_PIN_PORT =
  "this IA server cannot pin existing software; it has no pin adapter";
const NOT_STARTED = "its planner or builder could not start";
const TOO_DEEP = `nested inventions go at most ${NESTED_MAX_DEPTH} levels deep, so this one was not started`;

/** One nested round of a parent's invent run: the run, its tally, and the parent's ledger as the round found it. */
export interface NestedRoundScope {
  readonly context: InventionServiceContext;
  readonly request: InventInput;
  readonly tally: NestedTally;
  readonly run: NestedRunScope;
  readonly ledger: InventionLedger;
}

/** What the pin of a nested leaf answered: its digest, or why there is none. */
interface Pin {
  readonly digest?: string;
  readonly detail: string;
}

/** How a leaf ended: `progressed` when it was pinned or its child moved, `stop` when the round must end. */
interface Settled {
  readonly progressed: boolean;
  readonly stop?: true;
}

/**
 * Leave the limitation of a leaf that stays unpinned. Without one the report of the run would
 * call the node unbuildable, because it stays ready to build.
 */
export const noteUnpinned = (
  tally: NestedTally,
  leaf: NestedLeaf,
  why: string,
): void => {
  const text = `nested invention in ${leaf.path} is not pinned: ${cut(why)}`;
  note(tally.refusals, leaf.node_id, text);
};

/** Ask the parent workspace for the pin of a nested leaf. */
const askPin = async (
  round: NestedRoundScope,
  leaf: NestedLeaf,
): Promise<Pin> => {
  const { context, request, ledger } = round;
  // Read from the node, the source has the type of the source union, with or without the kind `invention` in it.
  const source = existingSourceOfNode(ledger.nodes[leaf.node_id]);
  const found =
    source === undefined
      ? undefined
      : await context.probe.pinOf?.(request.workspace, source, OPERATION);
  if (found === undefined) return { detail: NO_PIN_PORT };
  if (!found.ok) return { detail: messageOf(found.error) };
  return found.value ?? { detail: "no pin was found" };
};

/** Record the pin of a leaf whose child has a digest, through a build submission with no files; a refused pin leaves a note. */
const pinLeaf = async (
  round: NestedRoundScope,
  leaf: NestedLeaf,
  row?: NestedRun,
): Promise<Settled> => {
  const { context, request, tally, run } = round;
  const pinned = await submitBuildInWorkspace(
    context,
    {
      workspace: request.workspace,
      node_id: leaf.node_id,
      files: [],
      test_files: [],
      edited_files: [],
      require_red: false,
      timeout_ms: PIN_TIMEOUT_MS,
    },
    run.signal,
  );
  if (!pinned.ok) {
    noteUnpinned(tally, leaf, messageOf(pinned.error));
    return { progressed: row?.moved === true };
  }
  markPinned(tally, leaf, row);
  return { progressed: true };
};

const markPinned = (
  tally: NestedTally,
  leaf: NestedLeaf,
  row?: NestedRun,
): void => {
  const rows = tally.nested ?? [];
  const alone: NestedRun = {
    node_id: leaf.node_id,
    path: leaf.path,
    phase: "complete",
    pinned: true,
    moved: false,
  };
  const marked = (entry: NestedRun): NestedRun =>
    entry === row ? { ...entry, pinned: true } : entry;
  // The row of this round's run is the pinned one; a leaf pinned without a run gets a row of its own.
  tally.nested = row === undefined ? [...rows, alone] : rows.map(marked);
  note(tally.refusals, leaf.node_id);
};

/**
 * Why the child of an unpinned leaf is not run now, or undefined when it may run. `why` is a
 * refusal to note; without it the leaf keeps the note it has.
 */
const heldBack = (
  round: NestedRoundScope,
  leaf: NestedLeaf,
): { readonly why?: string } | undefined => {
  const { tally, run } = round;
  if (run.depth >= NESTED_MAX_DEPTH) return { why: TOO_DEEP };
  if (budgetReached(tally)) return {};
  // A child whose last run neither moved nor ended pinned would do the same again in this call.
  const last = (tally.nested ?? []).findLast(
    (row) => row.node_id === leaf.node_id,
  );
  return last !== undefined && !last.moved && !last.pinned ? {} : undefined;
};

/** Re-read the project after each sibling, since it has its own journal. */
const childBudget = async (
  { context, request, tally }: NestedRoundScope,
  leaf: NestedLeaf,
): Promise<Result<number | undefined, string>> => {
  const left =
    tally.maxUsd === undefined
      ? undefined
      : tally.maxUsd - spentSoFar(tally).usd;
  const budget = await projectBudget(context, request.workspace, OPERATION);
  if (!budget.ok) return err(messageOf(budget.error));
  if (budget.value === null) return ok(left);
  const { folders, verdict } = budget.value;
  if (verdict.reached)
    return err(verdict.reason ?? "The project budget is spent.");
  const share = shareLeft(
    budget.value.budget,
    leaf.path,
    folders.get(leaf.path) ?? { usd: 0, day_usd: 0 },
  );
  const cap = Math.min(
    left ?? Infinity,
    share ?? Infinity,
    verdict.left_usd,
    inventInputSchema.shape.max_usd.unwrap().maxValue ?? Infinity,
  );
  return ok(cap);
};

/** Why a leaf is still unpinned after its child ran: the run's reason, else the pin's detail and what the child said first. */
const whyUnpinned = (pin: Pin, row: NestedRun): string => {
  if (row.reason !== undefined) return row.reason;
  const [first] = row.limitations ?? [];
  return first === undefined
    ? pin.detail
    : `${pin.detail} Its run ended with: ${first}`;
};

/**
 * Settle one nested leaf of the parent: ask its pin; with none, run its child (unless the depth,
 * the budget or a stuck child holds it back) and ask again; with a digest, record the pin. A leaf
 * left unpinned gets a note; nothing is reopened or replanned. Never call this inside an exclusive
 * task of the parent workspace: the pin takes that queue itself.
 */
export const settleNestedLeaf = async (
  round: NestedRoundScope,
  leaf: NestedLeaf,
): Promise<Settled> => {
  const { context, request, tally, run, ledger } = round;
  if (context.probe.pinOf === undefined) {
    noteUnpinned(tally, leaf, NO_PIN_PORT);
    return { progressed: false };
  }
  const first = await askPin(round, leaf);
  if (first.digest !== undefined) return pinLeaf(round, leaf);
  const held = heldBack(round, leaf);
  if (held !== undefined) {
    if (held.why !== undefined || !tally.refusals.has(leaf.node_id))
      noteUnpinned(tally, leaf, held.why ?? first.detail);
    return { progressed: false };
  }
  const budget = await childBudget(round, leaf);
  if (!budget.ok) {
    tally.notStarted = [budget.error];
    noteUnpinned(tally, leaf, budget.error);
    return { progressed: false, stop: true };
  }
  const built = await buildNestedChild(
    context,
    {
      request,
      ledger,
      leaf,
      ...(budget.value !== undefined && { budgetUsd: budget.value }),
    },
    run,
  );
  const { row } = built;
  tally.nested = [...(tally.nested ?? []), row];
  if (built.notStarted !== undefined) {
    tally.notStarted = [...(tally.notStarted ?? []), built.notStarted];
    noteUnpinned(tally, leaf, NOT_STARTED);
    return { progressed: row.moved, stop: true };
  }
  const second = await askPin(round, leaf);
  // A child test edit can be verified without changing the parent's build stamp.
  const previous = ledger.nodes[leaf.node_id]?.build;
  if (
    previous?.passed &&
    second.digest !== undefined &&
    second.digest === previous.pin?.digest
  ) {
    markPinned(tally, leaf, row);
    return { progressed: false };
  }
  if (second.digest !== undefined) return pinLeaf(round, leaf, row);
  noteUnpinned(tally, leaf, whyUnpinned(second, row));
  return { progressed: row.moved };
};
