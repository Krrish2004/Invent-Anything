import {
  completenessBrief,
  completenessGuidance,
  completenessLimitations,
  uncoveredRequirements,
  type Completeness,
} from "../../domain/invention/inventionCompleteness.js";
import { parseCompletenessAnswer } from "../../domain/invention/inventionCompletenessAnswer.js";
import { completenessRecord } from "../../domain/invention/inventionCompletenessRecord.js";
import {
  requirementSentences,
  uncheckedRequirements,
} from "../../domain/invention/inventionCompletenessSentences.js";
import { INVENTION_ROOT_ID } from "../../domain/invention/inventionLedger.js";
import type { InventionNextAction } from "../../domain/invention/inventionNextAction.js";
import type { ReviewerConfig } from "../../domain/invention/inventionReviewConfig.js";
import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import {
  agentFaultReason,
  reviewerBlock,
  reviewerCommand,
  runAgent,
  type AgentContext,
} from "./InventionAgentRun.js";
import { messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

/** The brief name of the critic; one workspace runs one critic at a time. */
const CRITIC = "critic";
/** The brief name of the map IA keeps. It is not the name of the run, so the run's answer and cost files are not touched. */
const MAP = "critic-map";

/** What the completeness critic adds to a result: its fields, its limitation lines and what its run cost. */
interface CompletenessReport {
  readonly fields: {
    readonly completeness?: Completeness;
    readonly next?: InventionNextAction;
  };
  readonly limitations: readonly string[];
  readonly spend?: InventionSpend;
  readonly fault?: RunFault;
}

const nothing = (): CompletenessReport => ({ fields: {}, limitations: [] });

interface CriticScope {
  readonly workspace: string;
  readonly signal?: AbortSignal;
  /** Check the caller's remaining allowance only when a reviewer would run. */
  readonly beforeRun?: () => Promise<string | undefined>;
}

const flat = (text: string): string => text.replace(/\s+/gu, " ").trim();

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The report of a critic that gave no usable answer: one limitation with the reason on one line, and the spend when the run reported one. */
const didNotRun = (
  reason: string,
  spend?: InventionSpend,
): CompletenessReport => ({
  fields: {},
  limitations: [`The completeness critic did not run: ${flat(reason)}`],
  ...(spend !== undefined && { spend }),
});

/** What a critic run checks: the reviewer that runs it, the ledger, its root and the requirement sentences of the goal; undefined when there is nothing to check. */
const subjectOf = async (
  context: AgentContext,
  workspace: string,
  operation: string,
) => {
  const reviewer = await reviewerBlock<ReviewerConfig>(
    context,
    workspace,
    operation,
  );
  // A block that says nothing about completeness asks for the critic, as the schema's default does.
  if (reviewer === undefined || reviewer.completeness === false)
    return undefined;
  const loaded = await loadInventionLedger(context.store, workspace, operation);
  if (!loaded.ok) return undefined;
  const ledger = loaded.value;
  const root = ledger.nodes[INVENTION_ROOT_ID];
  const sentences = requirementSentences(root?.goal ?? "");
  if (root === undefined || sentences.length === 0) return undefined;
  return { reviewer, ledger, root, sentences };
};

/** Keep the map as IA accepted it in `.ia/briefs/critic-map.md`. A write that fails is one limitation line and changes nothing else; it never throws. */
const keepMap = async (
  context: AgentContext,
  workspace: string,
  record: string,
  operation: string,
): Promise<string[]> => {
  const failed = (reason: string): string[] => [
    `The completeness map could not be written: ${flat(reason)}`,
  ];
  try {
    const { writeAgentBrief } = context.store;
    const written = await writeAgentBrief?.(workspace, MAP, record, operation);
    return written === undefined || written.ok
      ? []
      : failed(messageOf(written.error));
  } catch (cause: unknown) {
    return failed(reasonOf(cause));
  }
};

const check = async (
  context: AgentContext,
  scope: CriticScope,
  operation: string,
): Promise<CompletenessReport> => {
  const { workspace } = scope;
  const subject = await subjectOf(context, workspace, operation);
  if (subject === undefined) return nothing();
  const { reviewer, ledger, root, sentences } = subject;
  const chosen = reviewerCommand(
    context.probe,
    reviewer,
    "completeness",
    operation,
  );
  if (!chosen.ok) return didNotRun(messageOf(chosen.error));
  const reason = await scope.beforeRun?.();
  if (reason !== undefined) return didNotRun(reason);
  const ran = await runAgent(
    context,
    {
      workspace,
      name: CRITIC,
      brief: completenessBrief(ledger, inventionStatuses(ledger), sentences),
      command: chosen.value.command,
      timeoutMs: reviewer.timeout_ms,
      preset: chosen.value.preset,
      operation,
    },
    scope.signal,
  );
  const { answer, spend } = ran;
  if (ran.fault !== undefined)
    return {
      ...didNotRun(agentFaultReason(ran.fault), spend),
      fault: ran.fault,
    };
  if (!answer.ok) return didNotRun(ran.notStarted ?? answer.error, spend);
  const parsed = parseCompletenessAnswer(answer.value);
  if (!parsed.ok) return didNotRun(parsed.error, spend);
  const uncovered = uncoveredRequirements(sentences, parsed.value, ledger);
  const record = completenessRecord(sentences, parsed.value, uncovered);
  const unwritten = await keepMap(context, workspace, record, operation);
  // A goal longer than the sentences checked is never reported as covered in full.
  const unchecked = uncheckedRequirements(root.goal);
  const cutLine = `${unchecked} requirement sentence(s) of the goal after the first ${sentences.length} were not checked.`;
  const gaps = uncovered.length > 0;
  const completeness: Completeness = {
    requirements: sentences.length,
    uncovered,
    ...(spend !== undefined && { spend }),
    ...(gaps && { suggested_next: "extend_invention_tree" as const }),
  };
  // The action list is closed, so the step stays `complete` and its guidance names the tool.
  const next: InventionNextAction = {
    action: "complete",
    node_id: INVENTION_ROOT_ID,
    title: root.title,
    goal: root.goal,
    guidance: completenessGuidance(uncovered),
  };
  return {
    fields: { completeness, ...(gaps && { next }) },
    limitations: [
      ...completenessLimitations(uncovered),
      ...(unchecked > 0 ? [cutLine] : []),
      ...unwritten,
    ],
    ...(spend !== undefined && { spend }),
  };
};

/**
 * The result fields and limitations of one completeness check, made only when the invention is
 * complete and the workspace's reviewer asks for it: a read-only critic maps each requirement
 * sentence of the root goal to the nodes and tests that cover it. Uncovered requirements become
 * limitations and a next step that names extend_invention_tree, the sentences after the first 40
 * are one limitation, and the map as IA accepted it is kept in `.ia/briefs/critic-map.md`. A critic
 * that cannot run or answers badly is one limitation. It never throws.
 */
export const completenessReport = async (
  context: AgentContext,
  scope: CriticScope & { readonly complete: boolean },
  operation: string,
): Promise<CompletenessReport> => {
  if (!scope.complete) return nothing();
  try {
    return await check(context, scope, operation);
  } catch (cause: unknown) {
    return didNotRun(reasonOf(cause));
  }
};
