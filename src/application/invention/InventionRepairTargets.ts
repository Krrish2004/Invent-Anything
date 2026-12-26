import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { findNode } from "../../domain/invention/inventionModel.js";
import type {
  RepairFailure,
  RepairInventionInput,
  RepairResult,
  RepairTarget,
} from "../../domain/invention/inventionRepairRequests.js";
import { suspectsOf } from "../../domain/invention/inventionSuspects.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { runRepairTest } from "./InventionRepairTestRun.js";

/** The test command of a node: the one its recorded build ran, else the one its decision declares. */
const commandOf = (node: InventionNode): readonly string[] | undefined => {
  const { decision } = node;
  const decided =
    decision?.kind === "split" || decision?.kind === "buildable"
      ? decision.test_command
      : undefined;
  return node.build?.test_command ?? decided;
};

/** Start a repair only from a completed, failing command. */
const failureOf = async (
  context: HardenContext,
  at: { readonly request: RepairInventionInput; readonly node_id: string },
  command: readonly string[],
  signal: AbortSignal | undefined,
): Promise<Result<RepairFailure, string>> => {
  const { request, node_id } = at;
  const ran = await runRepairTest(context, request, command, signal);
  if (!ran.ok) return err(`Node ${node_id}: ${ran.error}`);
  if (ran.value.passed)
    return err(
      `Node ${node_id} passes now; call reverify_invention to record it.`,
    );
  return ok({ command, output: ran.value.output });
};

/**
 * One repair of one node: the command that must pass and its output, and the built leaves the
 * builder may change, ranked by the output. The command is run once to have the output, unless
 * the request is a change order, which runs nothing. The error is the reason the node is skipped:
 * it does not exist, records no test command, passes now, has no suspect, or names one that is no
 * built leaf at or upstream of it.
 */
export const repairTargetOf = async (
  context: HardenContext,
  at: {
    readonly ledger: InventionLedger;
    readonly request: RepairInventionInput;
    readonly node_id: string;
    readonly suspects?: readonly string[];
  },
  signal?: AbortSignal,
): Promise<Result<RepairTarget, string>> => {
  const { ledger, request, node_id } = at;
  const found = findNode(ledger, node_id);
  if (!found.ok) return err(found.error.message);
  const command = commandOf(found.value);
  if (command === undefined)
    return err(`Node ${node_id} records no test command.`);
  const { change } = request;
  const failure =
    change === undefined
      ? await failureOf(context, at, command, signal)
      : ok<RepairFailure>({ command, output: "", change });
  if (!failure.ok) return failure;
  const ranked = suspectsOf(
    ledger,
    node_id,
    {
      output: failure.value.output,
      only: at.suspects ?? request.suspects,
    },
    request.max_suspects,
  );
  if (!ranked.ok) return err(ranked.error);
  const { suspects, omitted, nested } = ranked.value;
  if (suspects.length === 0)
    return err(`Node ${node_id} has no built leaf upstream to repair.`);
  return ok({
    workspace: request.workspace,
    node_id,
    failure: failure.value,
    suspects,
    omitted,
    nested,
    test_files: found.value.build?.test_files.map((file) => file.path) ?? [],
    require_red: request.require_red,
    timeout_ms: request.timeout_ms,
  });
};

/** The preview rows of a call that applies nothing: the command of each node and the suspects its empty output ranks, with no process started. A node whose suspects cannot be ranked is previewed with none. */
export const previewOf = (
  ledger: InventionLedger,
  request: RepairInventionInput,
  nodeIds: readonly string[],
): NonNullable<RepairResult["preview"]> =>
  nodeIds.flatMap((node_id) => {
    const node = Object.hasOwn(ledger.nodes, node_id)
      ? ledger.nodes[node_id]
      : undefined;
    const command: readonly string[] =
      node === undefined ? [] : (commandOf(node) ?? []);
    const ranked = suspectsOf(
      ledger,
      node_id,
      { output: "", only: request.suspects },
      request.max_suspects,
    );
    return [
      {
        node_id,
        command: [...command],
        suspects: ranked.ok
          ? ranked.value.suspects.map((suspect) => suspect.node_id)
          : [],
        omitted: ranked.ok ? ranked.value.omitted : 0,
      },
    ];
  });
