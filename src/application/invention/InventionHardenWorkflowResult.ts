import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { HardenInventionInput } from "../../domain/invention/inventionHardenRequests.js";
import {
  hardenLimitations,
  weakAtEnd,
  type HardenedLeaf,
  type HardenResult,
  type HardenRound,
  type HardenStop,
} from "../../domain/invention/inventionHardenRounds.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { isIgnored } from "../../domain/invention/inventionMutationScore.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { latestRows } from "../../domain/invention/inventionSurveyJournal.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "harden_invention";

/** What the hardening tool returns: the projection with the loop's report. */
export type HardenOutcome = InventionResult & { readonly harden: HardenResult };

/** What a hardening call gathered by the time it stopped. */
interface HardenRecord {
  readonly rounds: readonly HardenRound[];
  readonly stopped: HardenStop;
  /** Every strengthening of the call, in the order it ran. */
  readonly leaves: readonly HardenedLeaf[];
  /** The strengthen brief of each leaf, from the last survey that found it weak. */
  readonly briefs: ReadonlyMap<string, string>;
  /** Limitation lines to keep: those of the rebuilds, then those of the last surveys. */
  readonly notes: readonly string[];
}

/**
 * The surviving mutants of the leaves still weak: those of each leaf's journal row for its current
 * passing build, without the mutants the request ignores. None when the store keeps no journal. A
 * journal that cannot be read gives none, and a line that says so.
 */
const survivorsOf = async (
  context: InventionServiceContext,
  request: HardenInventionInput,
  ledger: InventionLedger,
  weak: readonly string[],
): Promise<{
  readonly survivors: HardenResult["survivors"];
  readonly notes: readonly string[];
}> => {
  const { store } = context;
  if (store.readSurveyRows === undefined || weak.length === 0)
    return { survivors: [], notes: [] };
  const read = await store.readSurveyRows(request.workspace, OPERATION);
  if (!read.ok)
    return {
      survivors: [],
      notes: [
        `The survey journal could not be read, so the surviving mutants are not listed: ${messageOf(read.error)}`,
      ],
    };
  const rows = latestRows(read.value.rows);
  const ignore = request.ignore ?? [];
  const survivors = weak.flatMap((id) => {
    const node = Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;
    const build = node === undefined ? null : passingBuildId(node);
    const row = rows.find((r) => r.node_id === id && r.build_id === build);
    return (row?.survivors ?? [])
      .filter((survivor) => !isIgnored(survivor, ignore))
      .map((survivor) => ({ node_id: id, ...survivor }));
  });
  return { survivors, notes: [] };
};

/**
 * The result of a hardening call, read from the ledger as it is at the end: the rounds, why the
 * loop stopped and every strengthening, and for the leaves still weak their surviving mutants and
 * their strengthen briefs. Judging a survivor equivalent stays the caller's decision, so every
 * survivor the request does not ignore is listed.
 */
export const hardenOutcome = async (
  context: InventionServiceContext,
  request: HardenInventionInput,
  record: HardenRecord,
): Promise<Result<HardenOutcome, AnalysisError>> => {
  const { workspace } = request;
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const weak = weakAtEnd(record.rounds);
  const journal = await survivorsOf(context, request, loaded.value, weak);
  const harden: HardenResult = {
    rounds: [...record.rounds],
    stopped: record.stopped,
    survivors: journal.survivors,
    leaves: [...record.leaves],
  };
  const spends = record.leaves.flatMap((leaf) =>
    leaf.spend === undefined ? [] : [leaf.spend],
  );
  const limitations = [
    ...new Set([
      ...hardenLimitations(harden),
      ...record.notes,
      ...journal.notes,
    ]),
  ];
  return ok({
    ...projectInvention(loaded.value),
    harden,
    briefs: weak.flatMap((id) => {
      const brief = record.briefs.get(id);
      return brief === undefined ? [] : [brief];
    }),
    ...(spends.length > 0 && { spend: addSpend(...spends) }),
    ...(limitations.length > 0 && { limitations }),
  });
};
