import { z } from "zod";

import { err, ok, type Result } from "../result.js";
import { safeParseJson } from "../safeJson.js";
import { leafCost } from "./inventionLeafReview.js";
import { INVENTION_ROOT_ID, inventionNodeIdSchema } from "./inventionLedger.js";
import type { InventionResult } from "./inventionResults.js";
import type { InventionSpend } from "./inventionSpend.js";

const REASON_LIMIT = 4000;
const MODEL_LIMIT = 8;
/** What `ia invent` tells the planner about a failed build that gave no reason. */
const NO_REASON = "The build failed and gave no reason.";

const rowFields = {
  at: z.iso.datetime({ offset: true }),
  /** The tool or command that ran. */
  operation: z.string().min(1).max(64),
  kind: z.enum(["planner", "builder", "glue", "reviewer"]),
  node_id: inventionNodeIdSchema,
  attempts: z.int().min(0),
  /** Success of this operation, including whether a critic returned a usable answer. */
  ok: z.boolean(),
  reason: z.string().max(REASON_LIMIT).exactOptional(),
  decision_fault: z.literal(true).exactOptional(),
  not_started: z.literal(true).exactOptional(),
  models: z.array(z.string().max(64)).max(MODEL_LIMIT).exactOptional(),
  usd: z.number().min(0).exactOptional(),
};

/** One settled outcome in `.ia/runs.jsonl`. A builder's dollars include its leaf reviews. */
export const inventionRunRowSchema = z.strictObject(rowFields);

/** Inferred type of {@link inventionRunRowSchema}. */
export type InventionRunRow = z.infer<typeof inventionRunRowSchema>;

/** What a reader accepts: the same fields, with unknown keys dropped, so a row a newer IA wrote still loads. */
const readRowSchema = z.object(rowFields);

type PlannedEntry = NonNullable<InventionResult["planned"]>[number];
type DispatchedEntry = NonNullable<InventionResult["dispatched"]>[number];

/** The planned and dispatched entries of one tool result or of one invent round. */
export interface InventionRunEntries {
  readonly planned?: readonly PlannedEntry[] | undefined;
  readonly dispatched?: readonly DispatchedEntry[] | undefined;
  readonly critic?: {
    readonly spend: InventionSpend;
    readonly ok: boolean;
    readonly reason?: string;
  };
}

/** Rows read from journal text, and the 1-based numbers of the lines that could not be read. */
export interface InventionRunRead {
  readonly rows: readonly InventionRunRow[];
  readonly skipped: readonly {
    readonly line: number;
    readonly reason: string;
  }[];
}

type Stamp = Pick<InventionRunRow, "at" | "operation">;

const cutReason = (text: string): string =>
  text.length <= REASON_LIMIT ? text : `${text.slice(0, REASON_LIMIT - 1)}…`;

const sharedFields = (
  entry: { readonly reason?: string; readonly not_started?: true },
  spend: InventionSpend | undefined,
) => ({
  ...(entry.reason !== undefined && { reason: cutReason(entry.reason) }),
  ...(entry.not_started === true && { not_started: entry.not_started }),
  ...(spend !== undefined && { usd: spend.usd }),
});

const plannerRow = (stamp: Stamp, entry: PlannedEntry): InventionRunRow => ({
  ...stamp,
  kind: "planner",
  node_id: entry.node_id,
  attempts: entry.attempts,
  ok: entry.decided !== null,
  ...sharedFields(entry, entry.spend),
  ...(entry.model !== undefined && { models: [entry.model] }),
});

const builderRow = (stamp: Stamp, entry: DispatchedEntry): InventionRunRow => {
  const models = (entry.models ?? []).slice(-MODEL_LIMIT);
  return {
    ...stamp,
    kind: entry.glue === true ? "glue" : "builder",
    node_id: entry.node_id,
    attempts: entry.attempts,
    ok: entry.passed,
    ...sharedFields(entry, leafCost(entry)),
    ...(entry.decision_fault === true && {
      decision_fault: entry.decision_fault,
    }),
    ...(models.length > 0 && { models }),
  };
};

/**
 * Rows for the entries of one tool result or invent round, planner rows first, all stamped `at`.
 * A reason is cut to 4000 characters and `models` keeps the last 8 attempts.
 */
export const runRowsOf = (
  operation: string,
  at: string,
  entries: InventionRunEntries,
): InventionRunRow[] => {
  const stamp = { at, operation };
  const rows = [
    ...(entries.planned ?? []).map((entry) => plannerRow(stamp, entry)),
    ...(entries.dispatched ?? []).map((entry) => builderRow(stamp, entry)),
  ];
  const { critic } = entries;
  if (critic !== undefined)
    rows.push({
      ...stamp,
      kind: "reviewer",
      node_id: INVENTION_ROOT_ID,
      attempts: critic.spend.runs,
      ok: critic.ok,
      ...sharedFields(critic, critic.spend),
    });
  return rows;
};

/** Forget what is kept for the nodes below `nodeId`; a Map allows deleting while its keys are walked. */
const forgetBelow = (kept: Map<string, string>, nodeId: string): void => {
  for (const id of kept.keys())
    if (id.startsWith(`${nodeId}.`)) kept.delete(id);
};

/**
 * Node id to the reason of its latest builder or glue row, when that row failed. A run that could
 * not start says nothing about the build and is skipped. A planner row means its node was open
 * then, so the nodes that were below it are gone and their failures are forgotten: a new node can
 * take such an id. When that row decided the node, the node's own failure is forgotten too: it
 * belonged to the decision the new one replaced. A planner that refused or could not start keeps
 * it, since the node is still open. A regroup or swap also renumbers nodes, which the journal
 * cannot see.
 */
export const lastFailures = (
  rows: readonly InventionRunRow[],
): ReadonlyMap<string, string> => {
  const failures = new Map<string, string>();
  for (const row of rows) {
    if (row.kind === "planner") {
      forgetBelow(failures, row.node_id);
      if (row.ok) failures.delete(row.node_id);
      continue;
    }
    // Neither a completeness check nor test strengthening replaces a build verdict.
    if (row.kind === "reviewer" || row.operation === "harden_invention")
      continue;
    if (row.not_started === true) continue;
    if (row.ok) failures.delete(row.node_id);
    else failures.set(row.node_id, row.reason ?? NO_REASON);
  }
  return failures;
};

/** Node id to the model of its latest decided planner row; a decision by a planner with no model has none. */
const decidersOf = (rows: readonly InventionRunRow[]): Map<string, string> => {
  const deciders = new Map<string, string>();
  for (const row of rows) {
    if (row.kind !== "planner") continue;
    forgetBelow(deciders, row.node_id);
    if (!row.ok) continue;
    const model = row.models?.[0];
    if (model === undefined) deciders.delete(row.node_id);
    else deciders.set(row.node_id, model);
  }
  return deciders;
};

/**
 * Decision faults per planner model among the dispatched entries of one tool call: an entry with
 * `decision_fault` is charged to the model of its node's latest decided planner row in `rows`.
 * As in an invent run, glue entries and builds that could not start count nothing, and a fault on
 * a node no planner model decided is charged to no model. A decision made by hand leaves no row,
 * so a fault on it goes to the model that decided the node before, if one did.
 */
export const plannerFaults = (
  rows: readonly InventionRunRow[],
  dispatched: readonly DispatchedEntry[],
): ReadonlyMap<string, number> => {
  const deciders = decidersOf(rows);
  const faults = new Map<string, number>();
  for (const entry of dispatched) {
    if (entry.decision_fault !== true) continue;
    if (entry.glue === true || entry.not_started === true) continue;
    const model = deciders.get(entry.node_id);
    if (model !== undefined) faults.set(model, (faults.get(model) ?? 0) + 1);
  }
  return faults;
};

const parseLine = (text: string): Result<InventionRunRow, string> => {
  const json = safeParseJson(text);
  if (!json.ok) return err(`not valid JSON: ${json.error}`);
  const checked = readRowSchema.safeParse(json.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return err(
    `does not match the row schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads journal text leniently: a blank line is passed over, an unreadable line is skipped and reported. */
export const parseRunRows = (text: string): InventionRunRead => {
  const rows: InventionRunRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    const parsed = parseLine(line);
    if (parsed.ok) rows.push(parsed.value);
    else skipped.push({ line: index + 1, reason: parsed.error });
  }
  return { rows, skipped };
};
