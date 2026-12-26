import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventInput } from "../../domain/invention/inventionInventRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import {
  nestedInventions,
  type NestedLeaf,
} from "../../domain/invention/inventionNested.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import {
  decompositionClosed,
  inventionStatuses,
} from "../../domain/invention/inventionStatus.js";
import { ok, type Result } from "../../domain/result.js";
import { pinChanged } from "./InventionExistingBuild.js";
import { noteUnpinned, settleNestedLeaf } from "./InventionInventNestedLeaf.js";
import type { NestedTally } from "./InventionInventSpend.js";
import { stopped } from "./InventionInventStops.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { NestedRunScope } from "./InventionNestedChild.js";
import { nestedChildLedger } from "./InventionNestedChildFolder.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "invent";

/** Recheck live pins, including child files and tests. Never recreate a missing
 * or unreadable previously pinned child on resume. Verify reports its lost pin. */
export const nestedWork = async (
  context: InventionServiceContext,
  workspace: string,
  ledger: InventionLedger,
): Promise<NestedLeaf[]> => {
  const leaves = nestedInventions(ledger);
  if (leaves.length === 0) return [];
  const statuses = inventionStatuses(ledger);
  if (!decompositionClosed(statuses)) return [];
  const work: NestedLeaf[] = [];
  for (const leaf of leaves) {
    const status = statuses.get(leaf.node_id);
    if (status === "ready_to_build") work.push(leaf);
    if (status !== "complete") continue;
    const node = ledger.nodes[leaf.node_id];
    if (!node || !(await pinChanged(context.probe, workspace, node))) continue;
    const child = await nestedChildLedger(context, workspace, leaf.path);
    if (child !== null) work.push(leaf);
  }
  return work;
};

/** A completed parent has no planning step between selection and settlement. */
export interface NestedRoundRun extends NestedRunScope {
  readonly resume?: {
    readonly ledger: InventionLedger;
    readonly work: readonly NestedLeaf[];
  };
}

/** A leaf the round did not reach keeps the note it has, or gets one. */
const noteUnreached = (
  tally: NestedTally,
  leaves: readonly NestedLeaf[],
): void => {
  for (const leaf of leaves)
    if (!tally.refusals.has(leaf.node_id))
      noteUnpinned(tally, leaf, "the run stopped before its turn");
};

/**
 * Build and pin the nested inventions of a parent, one after another, before its own leaves are
 * dispatched. It runs only once the parent's decomposition is closed: a pin is refused before
 * that, and a child must not run again in every round while the parent is still being planned.
 * A parent with no nested leaf gets 0 and nothing else is called. The value is how many leaves
 * were pinned or had a child that moved; the tally gets a row per child run, the child's spend,
 * and a note for every leaf left unpinned. Only a parent ledger that cannot be loaded is an
 * error. Never call this inside an exclusive task of the parent workspace.
 */
export const nestedRound = async (
  context: InventionServiceContext,
  request: InventInput,
  tally: NestedTally,
  run: NestedRoundRun,
): Promise<Result<number, AnalysisError>> => {
  const loaded = run.resume
    ? ok(run.resume.ledger)
    : await loadInventionLedger(context.store, request.workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const round = { context, request, tally, run, ledger };
  const work =
    run.resume?.work ?? (await nestedWork(context, request.workspace, ledger));
  let progressed = 0;
  for (const [index, leaf] of work.entries()) {
    if (await stopped(context, request.workspace, tally, run.signal)) {
      noteUnreached(tally, work.slice(index));
      break;
    }
    const settled = await settleNestedLeaf(round, leaf);
    if (settled.progressed) progressed += 1;
    context.progress?.(
      progressEvent(OPERATION, "nested", {
        done: index + 1,
        total: work.length,
        node_id: leaf.node_id,
      }),
    );
    if (settled.stop === true) {
      noteUnreached(tally, work.slice(index + 1));
      break;
    }
  }
  return ok(progressed);
};
