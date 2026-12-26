import { z } from "zod";

import type { AnalysisError } from "../analysisErrorBase.js";
import { AnalysisInputError } from "../analysisErrorCore.js";

/**
 * Why a run can fail without its node being at fault: the model provider is at a usage or rate
 * limit, the provider answered with an error, the workspace changed under the run, the machine is
 * short of memory or disk, or a test passes and fails on unchanged files.
 */
export const RUN_FAULT_CLASSES = [
  "provider_limit",
  "provider_error",
  "workspace_busy",
  "host_short",
  "flaky_test",
] as const;

type RunFaultClass = (typeof RUN_FAULT_CLASSES)[number];

const DETAIL_LIMIT = 400;

/** A run fault: its class, when the provider says the call can be repeated, and the text it was read from. */
export const runFaultSchema = z.strictObject({
  class: z.enum(RUN_FAULT_CLASSES),
  retry_at: z.iso.datetime({ offset: true }).exactOptional(),
  detail: z.string().max(DETAIL_LIMIT).exactOptional(),
});

/** Inferred type of {@link runFaultSchema}. */
export type RunFault = z.infer<typeof runFaultSchema>;

/** The mark of a result row whose run met a fault: the fault without its text. */
export const stalledSchema = runFaultSchema.omit({ detail: true });

/** Inferred type of {@link stalledSchema}. */
export type Stalled = z.infer<typeof stalledSchema>;

/** A result row as the stall helpers read it: a planned or a dispatched entry. */
interface StallRow {
  readonly node_id: string;
  readonly not_started?: true;
  readonly stalled?: Stalled;
}

/** At most the 400 characters a fault's `detail` holds, cut with an ellipsis. */
export const detailOf = (text: string): string =>
  text.length <= DETAIL_LIMIT ? text : `${text.slice(0, DETAIL_LIMIT - 1)}…`;

/** The `observed.fault` marks of refusals that are not the node's, and the class of each. */
const FAULT_MARKS = new Map<string, RunFaultClass>([
  ["memory_short", "host_short"],
  ["sandbox_refused", "host_short"],
  ["host_short", "host_short"],
  ["child_limit", "host_short"],
  ["ledger_locked", "workspace_busy"],
  ["flaky_test", "flaky_test"],
]);

/** Rules whose refusal says another call changed the tree, a claim or the ledger under this run. */
const BUSY_RULES: ReadonlySet<string> = new Set([
  "decomposition_open",
  "upstream_changed",
  "upstream_incomplete",
  "claimed_elsewhere",
  "stale_revision",
]);

const classOfIssue = (observed: unknown): RunFaultClass | undefined => {
  if (observed === null || typeof observed !== "object") return undefined;
  const { rule, fault } = observed as { rule?: unknown; fault?: unknown };
  const mark = typeof fault === "string" ? FAULT_MARKS.get(fault) : undefined;
  if (mark !== undefined) return mark;
  return typeof rule === "string" && BUSY_RULES.has(rule)
    ? "workspace_busy"
    : undefined;
};

/**
 * The run fault of a refusal that is not the node's: the machine was short, the ledger was locked,
 * a test turned out flaky, or another call changed the workspace. Read from the structured issues,
 * never from the English text; the text is only kept as the detail.
 */
export const refusalFault = (error: AnalysisError): RunFault | undefined => {
  if (!(error instanceof AnalysisInputError)) return undefined;
  const found = error.issues
    .map((issue) => classOfIssue(issue.observed))
    .find((mark) => mark !== undefined);
  if (found === undefined) return undefined;
  const { userMessage } = error;
  return {
    class: found,
    ...(userMessage !== undefined && { detail: detailOf(userMessage) }),
  };
};

/** What each class says of a stalled node, after "Node <id>: ". */
const WHAT: Readonly<Record<RunFaultClass, string>> = {
  provider_limit: "the model provider is at its limit",
  provider_error: "the model provider answered with an error",
  workspace_busy: "the workspace changed under this run",
  host_short: "the machine is short of memory or disk",
  flaky_test: "its test passes and fails on unchanged files",
};

/** One line for a node whose run met a fault: what happened, that nothing was counted, and when to repeat the call. */
export const stalledNote = (nodeId: string, fault: RunFault): string => {
  const next =
    fault.retry_at === undefined
      ? "Fix the cause, then repeat this call."
      : `Repeat this call after ${fault.retry_at}.`;
  return `Node ${nodeId}: ${WHAT[fault.class]}; nothing was counted against the node and its files stay. ${next}`;
};

/** The mark a result row carries for a fault: its class and, when it has one, its retry time. */
export const stalledOf = (fault: RunFault): Stalled => ({
  class: fault.class,
  ...(fault.retry_at !== undefined && { retry_at: fault.retry_at }),
});

/** The note of every row that carries a stalled mark, in row order. */
export const stalledNotes = (rows: readonly StallRow[]): string[] =>
  rows.flatMap((row) =>
    row.stalled === undefined ? [] : [stalledNote(row.node_id, row.stalled)],
  );

/**
 * The mark to wait out before a stopped run goes on: the stalled mark with the latest retry time.
 * Undefined when no row is stalled, and when waiting cannot help: a stalled row names no time, or
 * a row could not start at all.
 */
export const stallToWaitOut = (
  rows: readonly StallRow[],
): Stalled | undefined => {
  if (rows.some((row) => row.not_started === true)) return undefined;
  const marks = rows.flatMap((row) =>
    row.stalled === undefined ? [] : [row.stalled],
  );
  if (marks.some((mark) => mark.retry_at === undefined)) return undefined;
  const timeOf = (mark: Stalled): number => Date.parse(mark.retry_at ?? "");
  return marks.toSorted((a, b) => timeOf(a) - timeOf(b)).at(-1);
};

/**
 * The milliseconds from `now` until the fault's retry time, at least 0. Undefined when the fault
 * names no time, and when the time is more than `capMs` away.
 */
export const waitMs = (
  fault: RunFault,
  now: Date,
  capMs: number,
): number | undefined => {
  if (fault.retry_at === undefined) return undefined;
  const ms = Math.max(0, Date.parse(fault.retry_at) - now.getTime());
  return Number.isNaN(ms) || ms > capMs ? undefined : ms;
};
