import type { PlanAnswer } from "../../domain/invention/inventionPlanAnswer.js";
import { parsePlanAnswer } from "../../domain/invention/inventionPlanAnswer.js";
import type { KernelBriefFacts } from "../../domain/invention/inventionKernelConventions.js";
import * as Brief from "../../domain/invention/inventionPlanBrief.js";
import type { PlannedPanel } from "../../domain/invention/inventionPlanPanel.js";
import type { Stalled } from "../../domain/invention/inventionRunFault.js";
import { decisionInputOf } from "../../domain/invention/inventionDecideRequest.js";
import { newDecisionGuard } from "../../domain/invention/inventionNamedPaths.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { recordKnowledgeInWorkspace } from "./InventionEvidenceCheck.js";
import { priorArtForNode } from "./InventionGatherPriorArt.js";
import { messageOf } from "./InventionDispatchRun.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { askPlanner } from "./InventionPlanAsk.js";
import { withAttempt, type PlanSpendByModel } from "./InventionPlanSpend.js";
import { attemptsFor } from "./InventionPlanAttempts.js";
import { stalledFields } from "./InventionRunFaults.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";

const OPERATION = "plan_invention";

type Planner = NonNullable<InventionWorkspaceConfig["planner"]>;
type DecisionKind = "split" | "atomic_fact" | "buildable" | "blocked";

/** One node handed to the planner and what it decided (null when every attempt was refused). */
export interface PlannedNode {
  readonly node_id: string;
  readonly attempts: number;
  readonly decided: DecisionKind | null;
  readonly reason?: string;
  readonly spend?: InventionSpend;
  /** Each attempt is a run of its model; absent for an explicit planner command. */
  readonly spend_by_model?: PlanSpendByModel;
  /** The model of the attempt that decided the node, or of the last attempt when refused. */
  readonly model?: string;
  /** True when the planner could not start (not a refusal): the node is unchanged and no retry was made. */
  readonly not_started?: true;
  readonly panel?: PlannedPanel;
  /** A run fault stopped the planner before the attempt could count. */
  readonly stalled?: Stalled;
}

/** Where and how the planner runs for one node, and the workspace's test runner command. */
export interface PlanSite extends Pick<Brief.PlanBriefExtras, "references"> {
  readonly workspace: string;
  readonly planner: Planner;
  readonly command: readonly string[];
  /** The model `command` runs (preset planners only). */
  readonly model?: string;
  /** Deep nodes are planned with this command first; a refused node gets one more attempt with `command`. */
  readonly small?: {
    readonly command: readonly string[];
    readonly model: string;
    readonly depth: number;
  };
  readonly runner?: readonly string[];
  /** Leaf size the cheaper builder model takes; set when the builder has a small model. */
  readonly smallLoc?: number;
  readonly kernelBrief?: KernelBriefFacts;
  /** The argv of `ia invention-diff` on this machine, when the probe knows it. */
  readonly diffCommand?: readonly string[];
  /** True when the request asks planners to consider nested inventions. */
  readonly nested?: boolean;
}

/** Record the answer's knowledge when the node needs it, then apply its decision; null on success, else the reason. */
export const apply = async (
  context: InventionServiceContext,
  workspace: string,
  nodeId: string,
  answer: PlanAnswer,
): Promise<string | null> => {
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return messageOf(loaded.error);
  if (loaded.value.nodes[nodeId]?.knowledge === null) {
    const { knowledge } = answer;
    if (knowledge === undefined)
      return "knowledge is required: this node has none recorded yet.";
    const recorded = await recordKnowledgeInWorkspace(context, {
      workspace,
      node_id: nodeId,
      what_it_is: knowledge.what_it_is,
      what_it_does: knowledge.what_it_does,
      sources: knowledge.sources,
      ...(knowledge.how_it_works !== undefined && {
        how_it_works: knowledge.how_it_works,
      }),
    });
    if (!recorded.ok) return `knowledge refused: ${messageOf(recorded.error)}`;
  }
  const decision = decisionInputOf(answer.decision);
  const decided = await changeInWorkspace(
    context,
    { operation: OPERATION, workspace },
    { kind: "decide", node_id: nodeId, decision },
    newDecisionGuard(nodeId, decision),
  );
  return decided.ok ? null : `decision refused: ${messageOf(decided.error)}`;
};

/** The node to plan, and why its last decision failed when IA reopened it. */
export interface OpenNode {
  readonly ledger: InventionLedger;
  readonly nodeId: string;
  readonly previous?: string;
}

/** Build the brief shared by the single planner and panel. */
export const briefOf = async (
  context: InventionServiceContext,
  site: PlanSite,
  open: OpenNode,
): Promise<string> => {
  const { workspace, runner, smallLoc, diffCommand, kernelBrief, nested } =
    site;
  const { ledger, nodeId, previous } = open;
  const node = ledger.nodes[nodeId];
  const found =
    node === undefined || context.probe.priorArt === undefined
      ? undefined
      : await priorArtForNode(context, workspace, node, OPERATION);
  return Brief.planBrief(ledger, inventionStatuses(ledger), nodeId, {
    ...(site.references !== undefined && { references: site.references }),
    ...(runner !== undefined && { runner }),
    ...(smallLoc !== undefined && { smallLoc }),
    ...(diffCommand !== undefined && { diffCommand }),
    ...(kernelBrief !== undefined && { kernelBrief }),
    ...(nested === true && { nested }),
    ...(found?.ok === true && { priorArt: found.value }),
    ...(previous !== undefined && { previous }),
  });
};

interface Tail {
  readonly model: string | undefined;
  readonly spend: InventionSpend | undefined;
  readonly byModel?: PlanSpendByModel | undefined;
  readonly notStarted?: true;
  readonly stalled?: Stalled;
}

/** A node the planner left undecided, with the attempts made and why. */
const unplanned = (
  nodeId: string,
  attempts: number,
  reason: string,
  tail: Tail,
): PlannedNode => ({
  node_id: nodeId,
  attempts,
  decided: null,
  reason,
  ...(tail.notStarted === true && { not_started: true as const }),
  ...(tail.stalled !== undefined && { stalled: tail.stalled }),
  ...(tail.model !== undefined && { model: tail.model }),
  ...(tail.spend !== undefined && { spend: tail.spend }),
  ...(tail.byModel !== undefined && { spend_by_model: tail.byModel }),
});

/** Plan one node: brief, run, parse, record and decide, retrying with each refusal appended up to `attempts`. */
export const planNode = async (
  context: InventionServiceContext,
  site: PlanSite,
  open: OpenNode,
  signal?: AbortSignal,
): Promise<PlannedNode> => {
  const { workspace } = site;
  const { nodeId } = open;
  const { store } = context;
  let brief = await briefOf(context, site, open);
  let reason = "";
  let spend: InventionSpend | undefined;
  let byModel: PlanSpendByModel | undefined;
  await store.takePlanAnswer?.(workspace, nodeId, OPERATION);
  await store.takeRunCost?.(workspace, `plan-${nodeId}`, OPERATION);
  await store.takeRunFault?.(workspace, `plan-${nodeId}`, OPERATION);
  const plan = attemptsFor(site, nodeId);
  let model: string | undefined;
  for (let n = 1; n <= plan.length; n += 1) {
    const { command } = plan[n - 1]!;
    model = plan[n - 1]!.model;
    const written = await store.writeBrief?.(
      workspace,
      `plan-${nodeId}`,
      brief,
      OPERATION,
    );
    if (written === undefined || !written.ok)
      return unplanned(
        nodeId,
        n - 1,
        written?.ok === false ? messageOf(written.error) : "No brief store.",
        { model: undefined, spend, byModel },
      );
    const asked = await askPlanner(
      context,
      {
        workspace,
        nodeId,
        briefPath: written.value,
        command,
        timeoutMs: site.planner.timeout_ms,
        preset: model !== undefined,
      },
      undefined,
      signal,
    );
    if (asked.spend !== undefined) spend = addSpend(spend, asked.spend);
    if (asked.fault !== undefined) {
      const { reason, stalled } = stalledFields(nodeId, asked.fault);
      const tail = { model, spend, byModel, stalled };
      return unplanned(nodeId, n - 1, reason, tail);
    }
    if (asked.notStarted !== undefined)
      return unplanned(
        nodeId,
        n - 1,
        `The planner could not start: ${asked.notStarted}`,
        { model, spend, byModel, notStarted: true },
      );
    byModel = withAttempt(byModel, model, asked.spend);
    const parsed = asked.answer.ok
      ? parsePlanAnswer(asked.answer.value)
      : asked.answer;
    const failed = parsed.ok
      ? await apply(context, workspace, nodeId, parsed.value)
      : parsed.error;
    if (failed === null && parsed.ok)
      return {
        node_id: nodeId,
        attempts: n,
        decided: parsed.value.decision.kind as DecisionKind,
        ...(model !== undefined && { model }),
        ...(spend !== undefined && { spend }),
        ...(byModel !== undefined && { spend_by_model: byModel }),
      };
    reason = failed ?? "";
    brief = `${brief}\n\n## Attempt ${n} refused\n${reason}`;
  }
  return unplanned(nodeId, plan.length, reason, { model, spend, byModel });
};
