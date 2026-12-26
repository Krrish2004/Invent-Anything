import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { triageReport } from "../../domain/invention/inventionDefectTriage.js";
import { ok, type Result } from "../../domain/result.js";
import {
  closeNodeDefects,
  recordDefects,
  type DefectContext,
} from "./InventionDefects.js";
import { messageOf } from "./InventionRunStart.js";

/** The defect list after a test ran: a node whose test passes closes the defects that test found, and a failed run of the differential runner or the fuzzer records its failing cases. */

const OPERATION = "invention_defects";

/** One recorded build of a node, or one run of the whole suite (no node). */
interface TestedRun {
  readonly workspace: string;
  readonly passed: boolean;
  /** The node that was built. A run without a node records failing cases and closes nothing. */
  readonly node_id?: string;
  /** The test command that ran. When it is left out, the node's command is looked up in the ledger. */
  readonly command?: readonly string[];
  /** What the run printed, or the end of it. */
  readonly output?: string;
}

/** The test command of the run: the one given, else that of the node's recorded build, else that of its decision. */
const commandOf = async (
  context: DefectContext,
  run: TestedRun,
): Promise<readonly string[] | undefined> => {
  const { command, node_id: nodeId } = run;
  if (command !== undefined || nodeId === undefined) return command;
  const read = await context.store.read(run.workspace, OPERATION);
  const ledger = read.ok ? read.value : null;
  if (ledger === null) return undefined;
  const { nodes } = ledger;
  const node = Object.hasOwn(nodes, nodeId) ? nodes[nodeId] : undefined;
  const decision = node?.decision;
  const decided =
    decision?.kind === "split" || decision?.kind === "buildable"
      ? decision.test_command
      : undefined;
  return node?.build?.test_command ?? decided;
};

/** Close what a passing node's test found, or record what a failed run names; nothing for a run that is no report. */
const keep = async (
  context: DefectContext,
  run: TestedRun,
  now: () => Date,
): Promise<Result<unknown, AnalysisError>> => {
  const { workspace, node_id: nodeId, output } = run;
  if (run.passed) {
    if (nodeId === undefined) return ok(null);
    return closeNodeDefects(context, { workspace, node_id: nodeId }, now);
  }
  const finder = triageReport(output ?? "").finder;
  if (output === undefined || finder === undefined) return ok(null);
  const command = await commandOf(context, run);
  const found = {
    workspace,
    finder,
    report: output,
    ...(nodeId !== undefined && { node_id: nodeId }),
    ...(command !== undefined && { command }),
  };
  return recordDefects(context, found, now);
};

/**
 * The hook for a test that ran: call it after a node's build was recorded, passed or failed, and after a failed run of the whole suite.
 * A node whose test passed has its defects closed (`closeNodeDefects`). A failed run whose output is a report of `invention-diff` or `invention-fuzz`, by its own lines, has its failing cases recorded (`recordDefects`) with the finder the text shows; any other output records nothing.
 * It never fails its caller: the value is a sentence that says why the list could not be kept, or nothing. A store that keeps no defect list does nothing.
 */
export const recordBuildDefects = async (
  context: DefectContext,
  run: TestedRun,
  now: () => Date = () => new Date(),
): Promise<string | undefined> => {
  const { store } = context;
  if (store.appendDefects === undefined || store.readDefects === undefined)
    return undefined;
  const kept = await keep(context, run, now);
  return kept.ok
    ? undefined
    : `The defect list could not be updated (${messageOf(kept.error)}), so .ia/defects.jsonl misses this run.`;
};
