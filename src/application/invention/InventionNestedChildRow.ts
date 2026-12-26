import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import type { NestedRun } from "../../domain/invention/inventionNestedRuns.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import type { Result } from "../../domain/result.js";
import { stopsCall } from "./InventionDispatchTypes.js";
import { cut, messageOf, notStartedLimitation } from "./InventionRunStart.js";
import { wholeSuiteLimitation } from "./InventionWholeSuite.js";

/** How many of the child's limitations a row keeps, and how long each may be. */
const ROW_LIMITATIONS = 5;
const LIMITATION_LENGTH = 300;

/** How far a nested invention is by its ledger. */
interface ChildState {
  readonly nodes: number;
  readonly complete: number;
  readonly phase?: InventionResult["phase"];
}

/** Where a nested invention stands by its ledger; no ledger counts as nothing yet. */
export const nestedChildState = (
  ledger: InventionLedger | null,
): ChildState => {
  if (ledger === null) return { nodes: 0, complete: 0 };
  const { phase, progress } = projectInvention(ledger);
  return { nodes: progress.nodes, complete: progress.complete, phase };
};

/** The row of a leaf whose child was not run, with the reason. */
export const nestedRefusal = (leaf: NestedLeaf, why: string): NestedRun => ({
  node_id: leaf.node_id,
  path: leaf.path,
  pinned: false,
  moved: false,
  reason: cut(why),
});

/** Only the last attempt at each node can still be stalled after a retry. */
const stoppedRun = (rows: InventionResult["planned" | "dispatched"] = []) => {
  const latest = new Map(rows.map((row) => [row.node_id, row]));
  return [...latest.values()].find(stopsCall);
};

/** A child that stalled or could not start stops the parent too. */
export const nestedNotStarted = (
  leaf: NestedLeaf,
  result: InventionResult,
): string | undefined => {
  const planner = stoppedRun(result.planned);
  const entry = planner ?? stoppedRun(result.dispatched);
  if (entry === undefined) return undefined;
  const who = planner === undefined ? "builder" : "planner";
  const inner =
    entry.stalled === undefined
      ? notStartedLimitation(who, entry.node_id, entry.reason)
      : stalledNote(entry.node_id, entry.stalled);
  return `Node ${leaf.node_id}: the nested invention in ${leaf.path} stopped. ${inner.replace(/^Node /u, "Its node ")}`;
};

/** A pin proves identity. It does not clear a failed suite or verification. */
const childIssues = (result: InventionResult): string[] => {
  const { verification, whole_suite: suite } = result;
  return [
    ...new Set([
      ...(suite?.passed === false ? [wholeSuiteLimitation(suite)] : []),
      ...(verification?.problems ?? []),
      ...(result.limitations ?? []),
    ]),
  ];
};

/** A later run in the same folder supersedes its earlier findings, but never its spend. */
export const nestedLimitations = (rows: readonly NestedRun[]): string[] => {
  const latest = new Map(rows.map((row) => [row.path, row]));
  return [...latest.values()].flatMap((row) =>
    (row.limitations ?? []).map(
      (line) => `Node ${row.node_id}, nested invention in ${row.path}: ${line}`,
    ),
  );
};

/**
 * The row of one run of a child: its phase now, whether the run moved it, what the run spent, at
 * most five of its limitations, and the reason when the run failed. `pinned` is false: the round
 * sets it once the parent recorded the pin.
 *
 * The child moved when the run raised its count of nodes or of complete nodes. It also moved when
 * a reverify left a complete child unfinished, because a rebuild failed or the nodes built on a
 * rebuilt one were not all rebuilt: the next run of the child is then an invent run, which can
 * repair it. That run starts from an unfinished child and is judged by the counts alone, so this
 * adds one run and no loop. Both are read from the ledger and not from the phase the run answered:
 * a reverify answers with the changed files counted, so a rebuild that was refused, which leaves
 * the ledger as it was, would otherwise look like a move in every round.
 */
export const nestedChildRow = (
  leaf: NestedLeaf,
  run: {
    readonly before: ChildState;
    readonly after: ChildState;
    readonly result: Result<InventionResult, AnalysisError>;
  },
): NestedRun => {
  const { before, after, result } = run;
  const phase = result.ok ? result.value.phase : after.phase;
  const said = result.ok ? childIssues(result.value) : [];
  const limitations = said
    .slice(0, ROW_LIMITATIONS)
    .map((text) => cut(text, LIMITATION_LENGTH));
  const spend = result.ok ? result.value.spend : undefined;
  const grew = after.nodes > before.nodes || after.complete > before.complete;
  const fell = before.phase === "complete" && after.phase !== "complete";
  return {
    node_id: leaf.node_id,
    path: leaf.path,
    ...(phase !== undefined && { phase }),
    pinned: false,
    moved: grew || fell,
    ...(!result.ok && { reason: cut(messageOf(result.error)) }),
    ...(limitations.length > 0 && { limitations }),
    ...(spend !== undefined && { spend }),
  };
};
