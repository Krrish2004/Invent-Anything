import type { HardenInventionInput } from "../../domain/invention/inventionHardenRequests.js";
import type {
  HardenedLeaf,
  HardenStop,
} from "../../domain/invention/inventionHardenRounds.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import type { Builder } from "./InventionDispatchTypes.js";
import { existingSourceOfNode } from "./InventionExistingBuild.js";
import type { HardenContext, strengthenLeaf } from "./InventionHardenLeaf.js";
import {
  builderBudgetReached,
  type BuilderBudget,
} from "./InventionHardenLeafBudget.js";
import { progressFor } from "./InventionProgress.js";
import type { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { recordBuilderWork } from "./InventionToolCosts.js";

const OPERATION = "harden_invention";
const REVERIFY = "call reverify_invention.";

/** The two steps of a round, as ports so that a test can stand in for each. */
export interface HardenRoundPorts {
  readonly rebuild: typeof reverifyInWorkspace;
  readonly strengthen: typeof strengthenLeaf;
}

/** What a hardening call settles before its first round and hands to every round. */
export interface HardenSite {
  readonly context: HardenContext;
  readonly request: HardenInventionInput;
  readonly signal: AbortSignal | undefined;
  readonly ports: HardenRoundPorts;
  readonly builder: Builder;
  readonly command: readonly string[];
  /** The request of the rebuild after a strengthening: every stale node, going on past a failed one. */
  readonly rebuild: Parameters<typeof reverifyInWorkspace>[1];
}

/** What a hardening call remembers from round to round. */
export interface HardenMemory {
  /** Every strengthening of the call, in the order it ran. */
  readonly leaves: HardenedLeaf[];
  /** For each leaf strengthened in this call, the mutants its tests killed before that. */
  readonly killedBefore: Map<string, number>;
  /** Nodes whose rebuild failed in this call: they may have no passing build to survey. */
  readonly broken: Set<string>;
  /** The limitation lines of the rebuilds, and of files a builder changed outside its leaf. */
  readonly notes: string[];
}

/** The weak leaves of one survey that have a strengthen brief, and what each surveyed leaf's tests killed. */
export interface HardenWork {
  readonly strengthen: readonly {
    readonly node_id: string;
    readonly brief: string;
  }[];
  readonly killed: ReadonlyMap<string, number>;
}

/**
 * False for a leaf that a second builder run in this call cannot help: one whose strengthening
 * failed, and one that was strengthened and is weak again with no more mutants killed than before.
 * The survivors of the second are probably equivalent mutants, and judging that is the caller's
 * decision.
 */
const worthARun = (
  memory: HardenMemory,
  id: string,
  killed: number,
): boolean => {
  if (memory.leaves.some((leaf) => leaf.node_id === id && !leaf.strengthened))
    return false;
  const before = memory.killedBefore.get(id);
  return before === undefined || killed > before;
};

const budgetFor = (
  site: HardenSite,
  memory: HardenMemory,
): BuilderBudget | undefined => {
  const { max_usd: maxUsd } = site.request;
  if (maxUsd === undefined) return undefined;
  return {
    maxUsd,
    spent: addSpend(...memory.leaves.map((leaf) => leaf.spend)),
  };
};

/**
 * The nodes whose files no longer match their recorded build. Existing software is left out: it
 * records no files. None when the ledger cannot be read, which the result's own read reports.
 */
const changedNodes = async (site: HardenSite): Promise<string[]> => {
  const { context, request } = site;
  const { workspace } = request;
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return [];
  const ids = Object.values(loaded.value.nodes)
    .filter((node) => existingSourceOfNode(node) === undefined)
    .map((node) => node.node_id);
  return changedBuildNodes(context.probe, workspace, loaded.value, ids);
};

/**
 * Rebuild every stale node, as reverify_invention does, so that the splits above the strengthened
 * leaves are verified again. Its limitation lines are kept, a node whose rebuild failed is
 * remembered as broken, and the nodes it rebuilt are returned.
 */
const rebuildStale = async (
  site: HardenSite,
  memory: HardenMemory,
): Promise<ReadonlySet<string>> => {
  const { notes, broken } = memory;
  const rebuilt = new Set<string>();
  if (site.signal?.aborted === true) {
    notes.push(
      `The run was cancelled before the rebuild that follows a strengthening; ${REVERIFY}`,
    );
    return rebuilt;
  }
  const ran = await site.ports.rebuild(site.context, site.rebuild, site.signal);
  if (!ran.ok) {
    notes.push(
      `The rebuild that follows a strengthening could not run: ${messageOf(ran.error)}; ${REVERIFY}`,
    );
    return rebuilt;
  }
  notes.push(...(ran.value.limitations ?? []));
  for (const row of ran.value.rebuilt ?? []) {
    rebuilt.add(row.node_id);
    if (row.passed) broken.delete(row.node_id);
    else broken.add(row.node_id);
  }
  const waiting = ran.value.remaining?.length ?? 0;
  if (waiting > 0)
    notes.push(`${waiting} node(s) still wait for a rebuild; ${REVERIFY}`);
  return rebuilt;
};

/** The line for a node whose files a builder changed although the node was not that builder's leaf. */
const touchedNote = (id: string, rebuilt: boolean): string =>
  rebuilt
    ? `Node ${id} was rebuilt because its files changed during hardening.`
    : `Node ${id}'s files changed during hardening and it was not rebuilt; ${REVERIFY}`;

/**
 * One round's strengthening: each weak leaf that a builder run can still help goes to the builder,
 * one at a time and in survey order, and then the stale nodes are rebuilt. It stops before a leaf
 * when the run is cancelled or the builder spend reached `max_usd`, and after a start or journal
 * failure. IA puts back only a leaf's own files, so a node whose files changed during the round
 * without being a strengthened leaf is named in the notes. `memory` takes the outcomes, the killed
 * counts, the broken nodes and the notes.
 */
export const strengthenRound = async (
  site: HardenSite,
  memory: HardenMemory,
  work: HardenWork,
): Promise<{
  readonly strengthened: string[];
  readonly halted: HardenStop | undefined;
}> => {
  const { context, request, signal } = site;
  const note = progressFor(context, OPERATION);
  const killedOf = (id: string): number => work.killed.get(id) ?? 0;
  const todo = work.strengthen.filter((leaf) =>
    worthARun(memory, leaf.node_id, killedOf(leaf.node_id)),
  );
  if (todo.length === 0) return { strengthened: [], halted: undefined };
  const before = await changedNodes(site);
  const strengthened: string[] = [];
  const journalIssues = new Set<string>();
  let halted: HardenStop | undefined;
  for (const [index, leaf] of todo.entries()) {
    const id = leaf.node_id;
    if (signal?.aborted === true) break;
    const budget = budgetFor(site, memory);
    if (builderBudgetReached(budget)) {
      halted = "budget";
      break;
    }
    note("strengthening", index, todo.length, id);
    const outcome = await site.ports.strengthen(
      context,
      {
        workspace: request.workspace,
        node_id: id,
        brief: leaf.brief,
        builder: site.builder,
        command: site.command,
        ...(budget !== undefined && { budget }),
      },
      signal,
    );
    memory.leaves.push(outcome);
    const recorded = await recordBuilderWork(
      context,
      { workspace: request.workspace, operation: OPERATION },
      { ...outcome, passed: outcome.strengthened },
      journalIssues,
    );
    memory.notes.push(...recorded);
    if (outcome.strengthened) {
      strengthened.push(id);
      memory.killedBefore.set(id, killedOf(id));
    }
    const event = outcome.strengthened ? "strengthened" : "failed";
    note(event, index + 1, todo.length, id);
    if (outcome.stalled !== undefined)
      memory.notes.push(stalledNote(id, outcome.stalled));
    if (journalIssues.size > 0) {
      halted = "journal_error";
      break;
    }
    if (outcome.not_started === true || outcome.stalled !== undefined) {
      halted = "not_started";
      break;
    }
    if (!outcome.strengthened && builderBudgetReached(budget, outcome.spend)) {
      halted = "budget";
      break;
    }
  }
  if (signal?.aborted === true) halted = "cancelled";
  const now = await changedNodes(site);
  const touched = now.filter((id) => !before.includes(id));
  const rebuilt =
    strengthened.length > 0
      ? await rebuildStale(site, memory)
      : new Set<string>();
  for (const id of touched) memory.notes.push(touchedNote(id, rebuilt.has(id)));
  return { strengthened, halted };
};
