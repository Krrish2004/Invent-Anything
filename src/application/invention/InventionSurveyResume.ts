import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { passingBuildId } from "../../domain/invention/inventionStatus.js";
import { strengthenBrief } from "../../domain/invention/inventionStrengthenBrief.js";
import {
  latestRows,
  type InventionSurveyRow,
} from "../../domain/invention/inventionSurveyJournal.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";

/** One node's survey outcome: the result row, its strengthen brief and any limitations. */
export interface NodeSurvey {
  readonly row: NonNullable<InventionResult["survey"]>[number];
  readonly brief: string | null;
  readonly limitations: readonly string[];
}

/** The journal row of a surveyed node; a node with no score is journaled with 0. */
export const journalRow = (
  node: { readonly id: string; readonly buildId: number },
  surveyed: NodeSurvey["row"],
  survivors: NonNullable<InventionSurveyRow["survivors"]>,
  now: Date = new Date(),
): InventionSurveyRow => ({
  node_id: node.id,
  build_id: node.buildId,
  at: now.toISOString(),
  mutants: surveyed.mutants,
  killed: surveyed.killed,
  score: surveyed.score ?? 0,
  weak: surveyed.weak,
  survivors,
  ...(surveyed.unconfirmed !== undefined && {
    unconfirmed: surveyed.unconfirmed,
  }),
});

/** Append the row to the journal; a write failure becomes a limitation, never a lost result. */
export const appendOrNote = async (
  store: InventionLedgerStore,
  workspace: string,
  row: InventionSurveyRow,
  operation: string,
): Promise<string | null> => {
  if (store.appendSurveyRow === undefined) return null;
  try {
    const written = await store.appendSurveyRow(workspace, row, operation);
    return written.ok
      ? null
      : `The survey journal could not record node ${row.node_id}: ${written.error.message}; resume will survey it again.`;
  } catch (error) {
    return `The survey journal could not record node ${row.node_id}: ${error instanceof Error ? error.message : String(error)}; resume will survey it again.`;
  }
};

/** The journal rows keyed by node and build id. */
export const readJournal = async (
  store: InventionLedgerStore,
  workspace: string,
  operation: string,
): Promise<Result<ReadonlyMap<string, InventionSurveyRow>, AnalysisError>> => {
  const read = await (
    store.readSurveyRows as NonNullable<typeof store.readSurveyRows>
  ).call(store, workspace, operation);
  if (!read.ok) return read;
  const keyed = new Map<string, InventionSurveyRow>();
  for (const row of latestRows(read.value.rows))
    keyed.set(`${row.node_id}#${row.build_id}`, row);
  return ok(keyed);
};

/** The journal row for the node's current passing build, if any. */
export const currentRow = (
  journal: ReadonlyMap<string, InventionSurveyRow>,
  ledger: InventionLedger,
  id: string,
): InventionSurveyRow | undefined => {
  const node = ledger.nodes[id];
  const build = node === undefined ? null : passingBuildId(node);
  return build === null ? undefined : journal.get(`${id}#${build}`);
};

/** A node's outcome rebuilt from its journal row, with the brief from the row's survivors. */
export const resumedSurvey = (
  ledger: InventionLedger,
  row: InventionSurveyRow,
  minScore: number,
): NodeSurvey => {
  const node = ledger.nodes[row.node_id];
  const files = node?.build?.files.map((file) => file.path) ?? [];
  const scored = row.mutants > 0;
  const score = scored ? row.killed / row.mutants : null;
  const weak = scored ? (score ?? 0) < minScore : row.weak;
  const survivors = row.survivors ?? [];
  const brief =
    node === undefined || !scored
      ? null
      : strengthenBrief(
          {
            node_id: row.node_id,
            title: node.title,
            files,
            test_files: node.build?.test_files.map((file) => file.path) ?? [],
          },
          { mutants: row.mutants, killed: row.killed, survivors },
          minScore,
        );
  const limitations: string[] = [];
  if (!scored && weak)
    limitations.push(
      `Node ${row.node_id}'s tests failed without any mutant when it was journaled, so no score is given; rebuild it first.`,
    );
  if (weak && scored && row.survivors === undefined)
    limitations.push(
      `Node ${row.node_id} was resumed from a journal row without survivors, so it has no strengthen brief.`,
    );
  return {
    row: {
      node_id: row.node_id,
      mutants: row.mutants,
      killed: row.killed,
      score,
      weak,
      ...(row.unconfirmed !== undefined &&
        row.unconfirmed.length > 0 && { unconfirmed: row.unconfirmed }),
    },
    brief,
    limitations,
  };
};
