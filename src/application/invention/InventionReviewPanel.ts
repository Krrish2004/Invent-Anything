import { findNode } from "../../domain/invention/inventionModel.js";
import {
  applyRefutation,
  blockersOf,
  parseReviewAnswer,
  withLens,
  type LensFinding,
  type ReviewFinding,
} from "../../domain/invention/inventionReview.js";
import {
  refuteBrief,
  reviewBrief,
  type ReviewBriefInput,
} from "../../domain/invention/inventionReviewBrief.js";
import type {
  ReviewerConfig,
  ReviewLens,
} from "../../domain/invention/inventionReviewConfig.js";
import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import {
  addSpend,
  type InventionSpend,
} from "../../domain/invention/inventionSpend.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { err, ok, type Result } from "../../domain/result.js";
import {
  agentFaultReason,
  reviewerCommand,
  runAgent,
  type AgentAnswer,
  type AgentContext,
  type AgentRun,
} from "./InventionAgentRun.js";
import { inPool } from "./InventionRoundPlan.js";
import { cut, messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

/** Reviews run inside dispatch, so their runs and refusals carry its operation. */
const OPERATION = "dispatch_invention";
/** Most characters of a reason in a note: a failed agent's text (a sentence and 400 characters of output) fits whole, and a note stays under 500. */
const REASON_LIMIT = 430;
const SEVERITIES = ["blocker", "major", "minor"] as const;

/** One built leaf for the panel: its files, its test files and the command that ran them. */
export interface ReviewTarget {
  readonly workspace: string;
  readonly node_id: string;
  readonly files: readonly string[];
  readonly testFiles: readonly string[];
  readonly testCommand: readonly string[];
  /** The blockers of the leaf's previous attempt; each lens gets its own to check again. */
  readonly previous?: readonly LensFinding[];
}

/** What the panel found on one leaf: the lenses that gave a valid answer, their findings, and the summed spend of the runs that reported one. */
export interface PanelReview {
  readonly lenses: readonly string[];
  /** Blockers, then majors, then minors. A blocker here was upheld by the refutation, or the refutation did not run. */
  readonly findings: readonly LensFinding[];
  readonly spend?: InventionSpend;
  /** One line per lens without a valid answer, and one for a refutation that did not run. */
  readonly notes: readonly string[];
  readonly fault?: RunFault;
}

/** Why a reviewer run gave no findings: it could not start, it failed, or its answer was not valid. */
interface Failure {
  readonly kind: "not_started" | "failed" | "invalid";
  readonly reason: string;
}

/** The findings a reviewer run answered with, else why it gave none. */
type Found = Result<readonly ReviewFinding[], Failure>;

/** One reviewer run: what it found, and its spend (when it reported one) as fields to spread. */
interface Asked {
  readonly found: Found;
  readonly metadata: Pick<PanelReview, "spend" | "fault">;
}

/** What the runs of one review share: the reviewer's command and limits, and what the briefs are written from. */
interface Panel {
  readonly context: AgentContext;
  readonly signal: AbortSignal | undefined;
  readonly run: Omit<AgentRun, "name" | "brief">;
  /** Without previous blockers; its `nodeId` names the runs. */
  readonly input: ReviewBriefInput;
}

/** A reason on one line, cut so that its note stays short. */
const reasonOf = (text: string): string =>
  cut(text.replace(/\s+/gu, " ").trim(), REASON_LIMIT);

const failed = (kind: Failure["kind"], text: string): Found =>
  err({ kind, reason: reasonOf(text) });

const foundBy = ({ answer, notStarted, fault }: AgentAnswer): Found => {
  if (fault !== undefined) return failed("failed", agentFaultReason(fault));
  if (notStarted !== undefined) return failed("not_started", notStarted);
  if (!answer.ok) return failed("failed", answer.error);
  const parsed = parseReviewAnswer(answer.value);
  if (!parsed.ok) return failed("invalid", parsed.error);
  return ok(parsed.value.findings);
};

/** Run the reviewer once on a brief, under the brief's name. */
const ask = async (
  panel: Panel,
  name: string,
  brief: string,
): Promise<Asked> => {
  const { context, run, signal } = panel;
  const answer = await runAgent(context, { ...run, name, brief }, signal);
  const { fault, spend } = answer;
  return {
    found: foundBy(answer),
    metadata: {
      ...(spend !== undefined && { spend }),
      ...(fault !== undefined && { fault }),
    },
  };
};

const lensNote = (lens: string, { kind, reason }: Failure): string => {
  if (kind === "not_started")
    return `Lens ${lens}: the reviewer could not start (${reason}).`;
  if (kind === "invalid")
    return `Lens ${lens}: the answer was not valid (${reason}).`;
  return `Lens ${lens}: ${reason}`;
};

/** Run one lens on the leaf. Its brief lists the blockers this lens reported on the previous attempt, when it reported any; a lens without a valid answer gives a note and no findings. */
const throughLens = async (
  panel: Panel,
  lens: ReviewLens,
  previous: readonly LensFinding[],
): Promise<PanelReview> => {
  const own = previous.filter((finding) => finding.lens === lens);
  const brief = reviewBrief(lens, {
    ...panel.input,
    ...(own.length > 0 && { previous: own }),
  });
  const name = `review-${panel.input.nodeId}-${lens}`;
  const { found, metadata } = await ask(panel, name, brief);
  if (!found.ok) {
    const notes = [lensNote(lens, found.error)];
    return { lenses: [], findings: [], notes, ...metadata };
  }
  const findings = withLens(lens, found.value);
  return { lenses: [lens], findings, notes: [], ...metadata };
};

/** Put the claimed blockers to a refutation: a second reviewer, told to refute them, must uphold a blocker for it to stay one. Without a valid answer they all stand and a note says why. */
const afterRefutation = async (
  panel: Panel,
  claimed: readonly LensFinding[],
): Promise<Omit<PanelReview, "lenses">> => {
  const blockers = blockersOf(claimed);
  if (blockers.length === 0) return { findings: claimed, notes: [] };
  const name = `refute-${panel.input.nodeId}`;
  const brief = refuteBrief(panel.input, blockers);
  const { found: upheld, metadata } = await ask(panel, name, brief);
  if (upheld.ok) {
    const findings = applyRefutation(claimed, upheld.value);
    return { findings, notes: [], ...metadata };
  }
  if (metadata.fault !== undefined)
    return {
      findings: [],
      notes: [`The refutation stalled. ${upheld.error.reason}`],
      ...metadata,
    };
  const note = `The refutation did not run (${upheld.error.reason}); the claimed blockers stand.`;
  return { findings: claimed, notes: [note], ...metadata };
};

const didNotRun = (message: string): PanelReview => ({
  lenses: [],
  findings: [],
  notes: [`The review did not run: ${reasonOf(message)}`],
});

const reviewOf = async (
  context: AgentContext,
  reviewer: ReviewerConfig,
  target: ReviewTarget,
  signal: AbortSignal | undefined,
): Promise<PanelReview> => {
  const { store, probe } = context;
  const { workspace, node_id: nodeId } = target;
  // The only ledger read: in the real store each read restores the files a red or mutation check staged.
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return didNotRun(messageOf(loaded.error));
  const ledger = loaded.value;
  const node = findNode(ledger, nodeId);
  if (!node.ok) return didNotRun(node.error.message);
  const chosen = reviewerCommand(probe, reviewer, "review", OPERATION);
  if (!chosen.ok) return didNotRun(messageOf(chosen.error));
  const { timeout_ms: timeoutMs, concurrency } = reviewer;
  const { files, testFiles, testCommand } = target;
  const statuses = inventionStatuses(ledger);
  const panel: Panel = {
    context,
    signal,
    run: { workspace, ...chosen.value, timeoutMs, operation: OPERATION },
    input: { ledger, statuses, nodeId, files, testFiles, testCommand },
  };
  const previous = blockersOf(target.previous ?? []);
  let fault: RunFault | undefined;
  const parts = await inPool(reviewer.lenses, concurrency, async (lens) => {
    if (fault !== undefined) return undefined;
    const part = await throughLens(panel, lens, previous);
    fault ??= part.fault;
    return part;
  });
  const byLens = parts.filter((part) => part !== undefined);
  const claimed = byLens.flatMap((part) => part.findings);
  const settled = await afterRefutation(
    panel,
    fault === undefined ? claimed : [],
  );
  fault ??= settled.fault;
  const spends = [...byLens, settled].flatMap(({ spend }) =>
    spend === undefined ? [] : [spend],
  );
  return {
    lenses: byLens.flatMap((part) => part.lenses),
    findings: SEVERITIES.flatMap((severity) =>
      settled.findings.filter((finding) => finding.severity === severity),
    ),
    ...(spends.length > 0 && { spend: addSpend(...spends) }),
    ...(fault !== undefined && { fault }),
    notes: [...byLens.flatMap((part) => part.notes), ...settled.notes],
  };
};

/**
 * Review one built leaf. Each configured lens runs as a read-only agent on its own brief, at most
 * `reviewer.concurrency` at once; then the claimed blockers are put to one refutation run, and
 * only an upheld blocker stays one. It never throws and returns no Result: a review that cannot
 * run says so in `notes` and must not stop a build.
 */
export const reviewLeaf = async (
  context: AgentContext,
  reviewer: ReviewerConfig,
  target: ReviewTarget,
  signal?: AbortSignal,
): Promise<PanelReview> => {
  try {
    return await reviewOf(context, reviewer, target, signal);
  } catch (cause: unknown) {
    return didNotRun(cause instanceof Error ? cause.message : String(cause));
  }
};
