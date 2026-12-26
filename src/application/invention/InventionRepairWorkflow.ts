import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import {
  failingNodes,
  type RepairInventionInput,
  type RepairResult,
} from "../../domain/invention/inventionRepairRequests.js";
import { err, ok, type Result } from "../../domain/result.js";
import { readyToBuild } from "./InventionArchitectureGate.js";
import type { Builder } from "./InventionDispatchTypes.js";
import { builderCommand } from "./InventionDispatchRun.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import type { repairNode } from "./InventionRepairLeaf.js";
import { defectNodes } from "./InventionRepairDefects.js";
import { previewOf } from "./InventionRepairTargets.js";
import { repairNodes } from "./InventionRepairWorkflowRun.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import { messageOf } from "./InventionRunStart.js";

const OPERATION = "repair_invention";

/** The result of a repair call: the projection of the ledger with the repair's own report. */
export type RepairOutcome = InventionResult & {
  readonly repair: RepairResult;
};

/** The repair of one node, the entry of item v23-repair-leaf that the service passes, so a test can stand in for it. */
export type RepairNodePort = typeof repairNode;

/** The ports of the workflow: the repair of one node, with no default, so the service wires the leaf's entry. */
export interface RepairWorkflowPorts {
  readonly repair: RepairNodePort;
  readonly journalIssues?: Set<string> | undefined;
}

/** What a call settles before its first node: the configured builder and the command it runs. */
export interface Ready {
  readonly builder: Builder;
  readonly command: readonly string[];
}

/** One node to handle: the defect list adds the group's owner as the one suspect and the ids of its cases. */
export interface RepairEntry {
  readonly node_id: string;
  readonly suspects?: readonly string[];
  readonly ids?: readonly string[];
}

const refuse = (userMessage: string) =>
  err<AnalysisError>(
    new AnalysisInputError(OPERATION, {
      userMessage,
      conformsToInputContract: true,
    }),
  );

/** The builder and its command, or the refusal when a repair could not run the builder safely. */
const readied = async (
  context: HardenContext,
  workspace: string,
): Promise<Result<Ready, AnalysisError>> => {
  const { store, probe } = context;
  const config = await store.readConfig?.(workspace, OPERATION);
  if (config !== undefined && !config.ok) return config;
  const builder = config?.value.builder;
  if (builder === undefined)
    return refuse("Declare builder in .ia/config.json to repair.");
  if (store.writeBrief === undefined)
    return refuse("This store cannot write briefs.");
  if (probe.snapshotFiles === undefined)
    return refuse(
      "This server cannot protect source files: the probe lacks snapshotFiles.",
    );
  const command = builderCommand(context.probe, builder);
  if (!command.ok) return command;
  return ok({ builder, command: command.value });
};

/** The nodes to handle in order: the named ones, else the open defect groups with their owners, else the failing splits. A repeated id is handled once. */
const selected = async (
  context: HardenContext,
  request: RepairInventionInput,
  ledger: InventionLedger,
): Promise<RepairEntry[]> => {
  if (request.node_ids !== undefined)
    return [...new Set(request.node_ids)].map((node_id) => ({ node_id }));
  if (request.defects) {
    const groups = await defectNodes(context, request.workspace);
    return groups.map(({ node_id, suspects, ids }) => ({
      node_id,
      ...(suspects.length > 0 && { suspects }),
      ...(ids.length > 0 && { ids }),
    }));
  }
  return failingNodes(ledger).map((node_id) => ({ node_id }));
};

/**
 * Repair the splits whose recorded build failed, the named nodes, or the open defects: run each
 * failing test once more to have its output, rank the built leaves upstream of it as suspects and
 * hand each node to the repair of one node, or carry out one change order across the named leaves.
 * Without `apply` it previews and starts no process. One node at a time, in order, up to `limit`.
 */
export const repairInWorkspace = async (
  context: HardenContext,
  request: RepairInventionInput,
  ports: RepairWorkflowPorts,
  signal?: AbortSignal,
): Promise<Result<RepairOutcome, AnalysisError>> => {
  const { workspace } = request;
  if (
    request.change !== undefined &&
    (request.node_ids?.length !== 1 || request.suspects === undefined)
  )
    return refuse("A change order needs exactly one node id and the suspects.");
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const missing = request.node_ids?.find(
    (id) => !Object.hasOwn(ledger.nodes, id),
  );
  if (missing !== undefined) return refuse(`Node ${missing} does not exist.`);
  const architecture = await readyToBuild(
    context.store,
    workspace,
    ledger,
    OPERATION,
  );
  if (request.apply && !architecture.ok) return architecture;
  const all = await selected(context, request, ledger);
  if (!request.apply) {
    const ids = all.slice(0, request.limit).map((entry) => entry.node_id);
    return ok({
      ...projectInvention(ledger),
      ...(!architecture.ok && { limitations: [messageOf(architecture.error)] }),
      repair: {
        nodes: [],
        stopped: "done",
        skipped: [],
        preview: previewOf(ledger, request, ids),
      },
    });
  }
  const ready = await readied(context, workspace);
  if (!ready.ok) return ready;
  return repairNodes({
    context,
    request,
    ports,
    entries: all,
    ready: ready.value,
    signal,
  });
};
