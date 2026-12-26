import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  defectGroups,
  foldDefects,
  openDefects,
  settledRow,
  type DefectGroup,
  type DefectRow,
} from "../../domain/invention/inventionDefects.js";
import { triageReport } from "../../domain/invention/inventionDefectTriage.js";
import { defectRowsOf } from "../../domain/invention/inventionDefectTriageRows.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** The defect list of a workspace, `.ia/defects.jsonl`: recording the failing cases of a report, the open groups, and settling defects. No function here takes the workspace lock, so each may be called inside an exclusive section. */

const OPERATION = "invention_defects";

type Outcome<T> = Promise<Result<T, AnalysisError>>;

/** The defect-list members of the ledger store. */
export interface InventionDefectPorts {
  /** Append rows to `.ia/defects.jsonl` in one write. */
  readonly appendDefects?: (
    workspace: string,
    rows: readonly DefectRow[],
    operation: string,
  ) => Outcome<null>;
  /** Read the defect list; unreadable lines are skipped. */
  readonly readDefects?: (
    workspace: string,
    operation: string,
  ) => Outcome<{ readonly rows: readonly DefectRow[] }>;
}

/** The service context, whose store may keep a defect list. */
export type DefectContext = InventionServiceContext & {
  readonly store: InventionDefectPorts;
};

/** A report of failing cases and where it comes from. */
interface FoundReport {
  readonly workspace: string;
  readonly finder: DefectRow["finder"];
  readonly report: string;
  /** The node whose test printed the report. Only a report with a node closes defects. */
  readonly node_id?: string;
  /** That test's command, from which the command that runs one case alone is made. */
  readonly command?: readonly string[];
}

/** What a report changed: the rows of the cases it opened, and the ids of the defects it closed. */
interface Recorded {
  readonly added: readonly DefectRow[];
  readonly closed: readonly string[];
}

/** The rows on disk and a function that appends to them; no rows are appended without a write. */
interface DefectList {
  readonly rows: readonly DefectRow[];
  readonly append: (rows: readonly DefectRow[]) => Outcome<null>;
}

const noList = (): AnalysisError =>
  new AnalysisInputError(OPERATION, {
    userMessage: "This store keeps no defect list.",
    conformsToInputContract: true,
  });

/** The list of a workspace, or the refusal of a store that keeps none or cannot read it. */
const listOf = async (
  context: DefectContext,
  workspace: string,
): Outcome<DefectList> => {
  const { appendDefects, readDefects } = context.store;
  if (appendDefects === undefined || readDefects === undefined)
    return err(noList());
  const read = await readDefects(workspace, OPERATION);
  if (!read.ok) return read;
  const append = (rows: readonly DefectRow[]): Outcome<null> =>
    rows.length === 0
      ? Promise.resolve(ok(null))
      : appendDefects(workspace, rows, OPERATION);
  return ok({ rows: read.value.rows, append });
};

/** The ledger, in which the owners of stages are looked up; undefined when it cannot be read, since an owner is an extra. */
const ledgerOf = async (
  context: DefectContext,
  workspace: string,
): Promise<InventionLedger | undefined> => {
  const read = await context.store.read(workspace, OPERATION);
  return read.ok && read.value !== null ? read.value : undefined;
};

/** The closed row of a defect whose case passes now. */
const closedRow = (row: DefectRow, at: string): DefectRow =>
  settledRow(row, "closed", at, "passes now");

/** The defects of the report's finder and node that are not closed and that the report does not name. */
const unnamed = (
  latest: readonly DefectRow[],
  found: FoundReport,
  named: ReadonlySet<string>,
): DefectRow[] =>
  latest.filter(
    (row) =>
      row.state !== "closed" &&
      row.finder === found.finder &&
      row.node_id === found.node_id &&
      !named.has(row.case),
  );

/**
 * Record the failing cases that a report of `invention-diff` or `invention-fuzz` names, in one append. A case whose defect is open is not added again; one whose defect was repaired, refused or closed is opened again.
 * A complete report (`triageReport`) that comes with a node closes, with the note `passes now`, each defect of its finder and node that is not closed and that it does not name. A report without a node closes nothing: nothing says that its run covered the cases of an earlier one.
 * The ledger is read only when a case names a stage, for the leaf that owns it; a ledger that cannot be read gives no owners.
 */
export const recordDefects = async (
  context: DefectContext,
  found: FoundReport,
  now: () => Date = () => new Date(),
): Outcome<Recorded> => {
  const { workspace, node_id: nodeId, command } = found;
  const list = await listOf(context, workspace);
  if (!list.ok) return list;
  const { cases, complete } = triageReport(found.report);
  const staged = cases.some((triaged) => triaged.stage !== undefined);
  const ledger = staged ? await ledgerOf(context, workspace) : undefined;
  const at = now().toISOString();
  const rows = defectRowsOf(cases, {
    finder: found.finder,
    at,
    ...(nodeId !== undefined && { node_id: nodeId }),
    ...(command !== undefined && { command }),
    ...(ledger !== undefined && { ledger }),
  });
  const latest = foldDefects(list.value.rows);
  const open = new Set(openDefects(latest).map((row) => row.id));
  const added = rows.filter((row) => !open.has(row.id));
  const named = new Set(cases.map((triaged) => triaged.case));
  const closes = complete && nodeId !== undefined;
  const passing = closes ? unnamed(latest, found, named) : [];
  const closed = passing.map((row) => closedRow(row, at));
  const appended = await list.value.append([...added, ...closed]);
  if (!appended.ok) return appended;
  return ok({ added, closed: closed.map((row) => row.id) });
};

/** The groups of the open defects, the largest first; none for a store that keeps no list and after a failed read. */
export const openDefectGroups = async (
  context: DefectContext,
  workspace: string,
  operation: string,
): Promise<DefectGroup[]> => {
  const read = await context.store.readDefects?.(workspace, operation);
  return read?.ok === true ? defectGroups(openDefects(read.value.rows)) : [];
};

/** Append the row that `settled` makes of each defect that `pick` takes; the value is their count. */
const settle = async (
  context: DefectContext,
  workspace: string,
  pick: (row: DefectRow) => boolean,
  settled: (row: DefectRow) => DefectRow,
): Outcome<number> => {
  const list = await listOf(context, workspace);
  if (!list.ok) return list;
  const picked = foldDefects(list.value.rows).filter((row) => pick(row));
  const rows = picked.map((row) => settled(row));
  const appended = await list.value.append(rows);
  return appended.ok ? ok(rows.length) : appended;
};

/** Settle open defects: append a row with the new state, and the note when one is given, for each of the ids whose defect is open. The value is the number of rows appended; an id that names no open defect is passed over. */
export const settleDefects = (
  context: DefectContext,
  change: {
    readonly workspace: string;
    readonly ids: readonly string[];
    readonly state: "repaired" | "refused" | "closed";
    readonly note?: string;
  },
  now: () => Date = () => new Date(),
): Outcome<number> => {
  const wanted = new Set(change.ids);
  const at = now().toISOString();
  return settle(
    context,
    change.workspace,
    (row) => row.state === "open" && wanted.has(row.id),
    (row) => settledRow(row, change.state, at, change.note),
  );
};

/** After a node's test passed: close, with the note `passes now`, every defect that this node's test found and that is not closed yet (open, repaired or refused). The value is their count. */
export const closeNodeDefects = (
  context: DefectContext,
  passed: { readonly workspace: string; readonly node_id: string },
  now: () => Date = () => new Date(),
): Outcome<number> => {
  const at = now().toISOString();
  return settle(
    context,
    passed.workspace,
    (row) => row.state !== "closed" && row.node_id === passed.node_id,
    (row) => closedRow(row, at),
  );
};
