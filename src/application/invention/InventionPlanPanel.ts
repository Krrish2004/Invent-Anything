import {
  parsePlanAnswer,
  type PlanAnswer,
} from "../../domain/invention/inventionPlanAnswer.js";
import {
  candidateRefusal,
  candidateSummary,
  judgeSection,
  panelAngleId,
} from "../../domain/invention/inventionPlanCandidate.js";
import {
  panelApplies,
  type PlanPanel,
  type PlannedPanel,
} from "../../domain/invention/inventionPlanPanel.js";
import type { Result } from "../../domain/result.js";
import type { AgentAnswer, AgentContext } from "./InventionAgentRun.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { OpenNode, PlannedNode, PlanSite } from "./InventionPlanNode.js";
import {
  askCandidates,
  askPanel,
  panelCost,
  panelEntry,
  faultedEntry,
  stalledEntry,
  type PanelJob,
} from "./InventionPlanPanelRuns.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

const OPERATION = "plan_invention";

type Chosen = PlannedPanel["chosen"];
type Decided = NonNullable<PlannedNode["decided"]>;

/** Plans one open node: `planNode` is one, and so is the function `panelPlanner` returns. */
type NodePlanner<Context, Planned> = (
  context: Context,
  site: PlanSite,
  open: OpenNode,
  signal?: AbortSignal,
) => Promise<Planned>;

/** The planner's own steps a panel is built from: `planNode`, and its helpers that write a node's brief and apply an answer. */
export interface PanelPorts {
  readonly planNode: NodePlanner<InventionServiceContext, PlannedNode>;
  /** The planning brief of an open node, with every convention the single planner's brief carries. */
  readonly briefOf: (
    context: InventionServiceContext,
    site: PlanSite,
    open: OpenNode,
  ) => Promise<string>;
  /** Record the answer's knowledge when the node needs it, then apply its decision; null on success, else the reason. */
  readonly apply: (
    context: InventionServiceContext,
    workspace: string,
    nodeId: string,
    answer: PlanAnswer,
  ) => Promise<string | null>;
}

/** One candidate: its angle, its answer when it parsed, and why IA refuses it. */
interface Seat {
  readonly angle: string;
  readonly answer?: PlanAnswer;
  readonly refusal?: string;
}

/** True for a candidate that parsed and that IA does not refuse. */
const holds = (seat: Seat): seat is Seat & { readonly answer: PlanAnswer } =>
  seat.answer !== undefined && seat.refusal === undefined;

/** The run's answer as a planner answer, or why it is none. */
const answerOf = (run: AgentAnswer): Result<PlanAnswer, string> =>
  run.answer.ok ? parsePlanAnswer(run.answer.value) : run.answer;

/** Apply an answer to the job's node through the planner's own path: null when it was taken, else why not. */
const apply = (job: PanelJob, answer: PlanAnswer): Promise<string | null> =>
  job.ports.apply(job.context, job.site.workspace, job.open.nodeId, answer);

/** The node's panel report: how the decision was reached, how many candidates hold, and a line per candidate. */
const reportOf = (seats: readonly Seat[], chosen: Chosen): PlannedPanel => ({
  candidates: seats.length,
  valid: seats.filter(holds).length,
  chosen,
  summaries: seats.map((seat) => candidateSummary(seat.angle, seat)),
});

/** The candidates with the apply path's refusal on one of them, so the report says why it does not hold. */
const refusedBy = (
  seats: readonly Seat[],
  refused: Seat,
  refusal: string,
): readonly Seat[] =>
  seats.map((seat) => (seat === refused ? { ...seat, refusal } : seat));

/** The fields of a node the apply path decided by `answer`. */
const taken = (answer: PlanAnswer, panel: PlannedPanel) => ({
  decided: answer.decision.kind as Decided,
  panel,
});

/** No candidate holds: the single planner decides, and its entry also carries the panel's runs and report. */
const single = async (
  job: PanelJob,
  seats: readonly Seat[],
): Promise<PlannedNode> => {
  const { ports, context, site, open, signal } = job;
  const planned = await ports.planNode(context, site, open, signal);
  const panel = reportOf(seats, "single");
  return { ...planned, ...panelCost(job, planned), panel };
};

/**
 * Two or more candidates hold: ask the judge, up to the planner's attempts. Its answer goes through
 * the apply path like any planner answer, and a refusal is appended to its brief in the planner's
 * own attempt-note format. Null when every attempt was refused.
 */
const judge = async (
  job: PanelJob,
  base: string,
  seats: readonly Seat[],
): Promise<PlannedNode | null> => {
  const { site, open } = job;
  let brief = `${base}\n\n${judgeSection(seats.filter(holds))}`;
  for (let n = 1; n <= site.planner.attempts; n += 1) {
    const run = await askPanel(job, `judge-${open.nodeId}`, brief);
    if (run.fault !== undefined) return faultedEntry(job, n - 1, run.fault);
    if (run.notStarted !== undefined)
      return stalledEntry(job, n - 1, run.notStarted);
    const parsed = answerOf(run);
    const refusal = parsed.ok ? await apply(job, parsed.value) : parsed.error;
    if (refusal === null && parsed.ok)
      return panelEntry(job, n, taken(parsed.value, reportOf(seats, "judge")));
    brief = `${brief}\n\n## Attempt ${n} refused\n${refusal ?? ""}`;
  }
  return null;
};

/**
 * The decision for a node whose candidates IA has checked. None holds: the single planner. One
 * holds: it is applied. Two or more: the judge, and when every judge attempt is refused, the first
 * valid candidate. A candidate the apply path refuses is reported as refused.
 */
const decide = async (
  job: PanelJob,
  base: string,
  seats: readonly Seat[],
): Promise<PlannedNode> => {
  const [first, second] = seats.filter(holds);
  if (first === undefined) return single(job, seats);
  const alone = second === undefined;
  const judged = alone ? null : await judge(job, base, seats);
  if (judged !== null) return judged;
  const attempts = alone ? 1 : job.site.planner.attempts;
  const chosen = alone ? "only_valid" : "first_valid";
  const refusal = await apply(job, first.answer);
  if (refusal === null) {
    const report = reportOf(seats, chosen);
    return panelEntry(job, attempts, taken(first.answer, report));
  }
  const left = refusedBy(seats, first, refusal);
  if (alone) return single(job, left);
  const panel = reportOf(left, chosen);
  return panelEntry(job, attempts, { reason: refusal, panel });
};

/**
 * The panel for one node: ask the candidates, check each by the planner's own rules on the ledger
 * as it is once they have answered, and decide. A candidate that could not start ends the node as
 * the planner's own not-started entry, with nothing applied.
 */
const panelNode = async (job: PanelJob): Promise<PlannedNode> => {
  const { ports, context, site, open } = job;
  const base = await ports.briefOf(context, site, open);
  const runs = await askCandidates(job, base);
  const faults = runs.flatMap(({ fault }) =>
    fault === undefined ? [] : [fault],
  );
  const hardStop = faults.find((fault) => fault.retry_at === undefined);
  if (hardStop !== undefined) return faultedEntry(job, 0, hardStop);
  const stopped = runs.find((run) => run.notStarted !== undefined)?.notStarted;
  if (stopped !== undefined) return stalledEntry(job, 0, stopped);
  const latest = faults.sort(
    (a, b) => Date.parse(b.retry_at ?? "") - Date.parse(a.retry_at ?? ""),
  )[0];
  if (latest !== undefined) return faultedEntry(job, 0, latest);
  const { store } = context;
  const loaded = await loadInventionLedger(store, site.workspace, OPERATION);
  if (!loaded.ok)
    return panelEntry(job, 0, { reason: messageOf(loaded.error) });
  const seats = runs.map((run, index): Seat => {
    const angle = panelAngleId(index);
    const parsed = answerOf(run);
    if (!parsed.ok) return { angle, refusal: parsed.error };
    const { value: answer } = parsed;
    const refusal = candidateRefusal(loaded.value, open.nodeId, answer);
    return { angle, answer, ...(refusal !== null && { refusal }) };
  });
  return decide(job, base, seats);
};

/**
 * The function `planInWorkspace` calls for each open node. Without a panel (none, or a size of 1)
 * it is `ports.planNode` itself. With one, a node at most `panel.depth` levels below the root gets
 * `panel.size` candidate answers from different angles, a check of each, and a judge when two or
 * more hold; every decision goes through `ports.apply`, the path of any planner decision. A deeper
 * node, and any node when the store cannot write agent briefs, goes to `ports.planNode` unchanged.
 * A panel node never throws: a port that rejects leaves it undecided with the reason.
 */
export const panelPlanner = (
  panel: PlanPanel | undefined,
  ports: PanelPorts,
): NodePlanner<AgentContext, PlannedNode> => {
  if (panel === undefined || panel.size <= 1) return ports.planNode;
  const { size } = panel;
  return async (context, site, open, signal) => {
    const briefed = context.store.writeAgentBrief !== undefined;
    if (!briefed || !panelApplies(panel, open.nodeId))
      return ports.planNode(context, site, open, signal);
    const runs: AgentAnswer[] = [];
    const job = { ports, size, context, site, open, signal, runs };
    try {
      return await panelNode(job);
    } catch (cause: unknown) {
      const text = cause instanceof Error ? cause.message : String(cause);
      const reason = `The planner panel failed: ${text}`;
      // Every run past the candidates was a judge run.
      return panelEntry(job, Math.max(0, runs.length - size), { reason });
    }
  };
};
