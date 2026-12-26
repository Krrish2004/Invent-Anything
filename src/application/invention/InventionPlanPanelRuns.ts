import { angleSection } from "../../domain/invention/inventionPlanCandidate.js";
import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import { addSpend } from "../../domain/invention/inventionSpend.js";
import {
  runAgent,
  type AgentAnswer,
  type AgentContext,
} from "./InventionAgentRun.js";
import type { OpenNode, PlannedNode, PlanSite } from "./InventionPlanNode.js";
// Type-only imports back to the panel planner: they are erased at build time, so IA's import scan
// adds no edge for them and the two files stay separate leaves.
import type { PanelPorts } from "./InventionPlanPanel.js";
import { withAttempt, type PlanSpendByModel } from "./InventionPlanSpend.js";
import { inPool } from "./InventionRoundPlan.js";
import { stalledFields } from "./InventionRunFaults.js";

const OPERATION = "plan_invention";

/** The fields of a planned entry that say what its planner runs cost. */
type Cost = Pick<PlannedNode, "spend" | "spend_by_model">;

/** One panel node: the planner's ports and arguments, the panel size, and every run made so far. */
export interface PanelJob {
  readonly ports: PanelPorts;
  /** How many candidates the node gets. */
  readonly size: number;
  readonly context: AgentContext;
  readonly site: PlanSite;
  readonly open: OpenNode;
  readonly signal: AbortSignal | undefined;
  /** Every candidate and judge run of this node, in the order they ended; only `askPanel` appends. */
  readonly runs: AgentAnswer[];
}

/**
 * One planner run on a brief of its own name, with the site's normal command and model (never the
 * small model). The run is kept in `job.runs`, so every entry of the node counts what it cost.
 */
export const askPanel = async (
  job: PanelJob,
  name: string,
  brief: string,
): Promise<AgentAnswer> => {
  const { workspace, command, planner, model } = job.site;
  const run = await runAgent(
    job.context,
    {
      workspace,
      name,
      brief,
      command,
      timeoutMs: planner.timeout_ms,
      preset: model !== undefined,
      operation: OPERATION,
    },
    job.signal,
  );
  job.runs.push(run);
  return run;
};

/**
 * Ask every candidate, in seat order, on the base brief and its own angle, at most the planner's
 * concurrency at a time. No candidate starts once one could not start, so the result may be short.
 */
export const askCandidates = async (
  job: PanelJob,
  base: string,
): Promise<AgentAnswer[]> => {
  const { site, open, size } = job;
  let halted = false;
  const runs = await inPool(
    Array.from({ length: size }, (_, index) => index),
    site.planner.concurrency ?? 1,
    async (index) => {
      if (halted) return undefined;
      const name = `panel-${open.nodeId}-${index + 1}`;
      const brief = `${base}\n\n${angleSection(index)}`;
      const run = await askPanel(job, name, brief);
      if (run.fault !== undefined || run.notStarted !== undefined)
        halted = true;
      return run;
    },
  );
  return runs.filter((run): run is AgentAnswer => run !== undefined);
};

/**
 * What the job's runs cost on top of `from`: the sum of the spends they reported and, per model,
 * one attempt for each run that started. A run that could not start is no attempt, as in `planNode`.
 */
export const panelCost = (job: PanelJob, from: Cost = {}): Cost => {
  const { runs, site } = job;
  const spends = [from.spend, ...runs.map((run) => run.spend)];
  const paid = spends.some((spend) => spend !== undefined);
  const byModel = runs.reduce<PlanSpendByModel | undefined>(
    (total, run) =>
      run.spend !== undefined ||
      (run.notStarted === undefined && run.fault === undefined)
        ? withAttempt(total, site.model, run.spend)
        : total,
    from.spend_by_model,
  );
  return {
    ...(paid && { spend: addSpend(...spends) }),
    ...(byModel !== undefined && { spend_by_model: byModel }),
  };
};

/**
 * The node's planned entry: the judge runs made, the caller's fields (the node is undecided unless
 * they say otherwise), the site's model, and what every run so far cost.
 */
export const panelEntry = (
  job: PanelJob,
  attempts: number,
  fields: Partial<PlannedNode>,
): PlannedNode => ({
  node_id: job.open.nodeId,
  attempts,
  decided: null,
  ...fields,
  ...(job.site.model !== undefined && { model: job.site.model }),
  ...panelCost(job),
});

/** The entry of a node whose candidate or judge could not start: nothing was applied, and the plan call stops. */
export const stalledEntry = (
  job: PanelJob,
  attempts: number,
  why: string,
): PlannedNode =>
  panelEntry(job, attempts, {
    reason: `The planner could not start: ${why}`,
    not_started: true,
  });

export const faultedEntry = (
  job: PanelJob,
  attempts: number,
  fault: RunFault,
): PlannedNode =>
  panelEntry(job, attempts, stalledFields(job.open.nodeId, fault));
