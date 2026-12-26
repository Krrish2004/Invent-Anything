import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import {
  addReviewRound,
  reviewRecord,
  withReviewNote,
  type LeafReview,
} from "../../domain/invention/inventionLeafReview.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import {
  blockedMessage,
  blockersOf,
  type LensFinding,
} from "../../domain/invention/inventionReview.js";
import {
  reviewerConfigSchema,
  reviewsLeaf,
} from "../../domain/invention/inventionReviewConfig.js";
import { reviewerBlock, type AgentContext } from "./InventionAgentRun.js";
import {
  reviewLeaf,
  type PanelReview,
  type ReviewTarget,
} from "./InventionReviewPanel.js";
import { cut, messageOf } from "./InventionRunStart.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";

/** Reviews run inside dispatch: the config read, the ledger read and the record carry its operation. */
const OPERATION = "dispatch_invention";
/** The gate answers for the build submission, so its refusals carry that operation. */
const SUBMIT = "submit_invention_build";
/** Most characters of a reason in a note, so that the note stays under 500. */
const REASON_LIMIT = 430;

/** Asked by the build submission after the tests passed and before the build is recorded: the error that refuses the build, or null to record it. */
export type BuildGate = (
  submitted: SubmitInventionBuildInput,
) => Promise<AnalysisError | null>;

/** The reviews of one leaf across its attempts. */
export interface LeafReviews {
  /** The gate of one attempt. On the last attempt nothing can be sent back, so blockers do not refuse the build. */
  readonly gate: (at: { readonly last: boolean }) => BuildGate;
  /** What the rounds so far found and cost; undefined before the first round. */
  readonly result: () => LeafReview | undefined;
}

/** The leaf under review. */
interface Leaf {
  readonly workspace: string;
  readonly node_id: string;
}

/** What `withLeafReview` reads of a leaf's outcome; an outcome type that already names `review` must agree with it. */
interface Reviewable {
  readonly node_id: string;
  readonly passed: boolean;
  readonly review?: LeafReview;
}

/** One run of the panel on a submitted build, given the blockers of the round before. */
type Round = (
  submitted: SubmitInventionBuildInput,
  previous: readonly LensFinding[],
) => Promise<PanelReview>;

/** A reason on one line, cut so that its note stays short. */
const reasonOf = (text: string): string =>
  cut(text.replace(/\s+/gu, " ").trim(), REASON_LIMIT);

/** The refusal that sends a build back to its builder; dispatch appends it to the brief as the attempt note. */
const refusal = (blockers: readonly LensFinding[]): AnalysisError =>
  new AnalysisInputError(SUBMIT, {
    userMessage: blockedMessage(blockers),
    conformsToInputContract: true,
  });

const cancelled = (signal: AbortSignal | undefined): AnalysisError =>
  new AnalysisCancelledError(SUBMIT, {
    cause: signal?.reason,
    userMessage:
      "The call was cancelled during the review, so the build was not recorded.",
  });

/** What the panel reads of a submitted build: its files (the edited ones too), its tests and their command, and the blockers of the round before when it had any. */
const targetOf = (
  leaf: Leaf,
  submitted: SubmitInventionBuildInput,
  previous: readonly LensFinding[],
): ReviewTarget => ({
  workspace: leaf.workspace,
  node_id: leaf.node_id,
  files: [...submitted.files, ...submitted.edited_files],
  testFiles: submitted.test_files,
  testCommand: submitted.test_command ?? [],
  ...(previous.length > 0 && { previous }),
});

/** Keep the rounds of one leaf: each gate call runs the panel once and adds what it found and cost. */
const tracked = (round: Round, signal?: AbortSignal): LeafReviews => {
  let kept: LeafReview | undefined;
  let previous: readonly LensFinding[] = [];
  // Asked anew each time: the signal can change while the panel runs.
  const aborted = (): boolean => signal?.aborted === true;
  const judged = async (
    submitted: SubmitInventionBuildInput,
    last: boolean,
  ): Promise<AnalysisError | null> => {
    if (aborted()) return cancelled(signal);
    const found = await round(submitted, previous);
    const blockers = blockersOf(found.findings);
    // A cancelled review is no verdict: a lens that was cut short found nothing, and a refutation that was cut short upheld every claim.
    const stopped = aborted();
    const sent = !stopped && !last && blockers.length > 0;
    kept = addReviewRound(kept, found, sent);
    previous = blockers;
    if (stopped) return cancelled(signal);
    return sent ? refusal(blockers) : null;
  };
  return {
    gate: (at) => (submitted) => judged(submitted, at.last),
    result: () => kept,
  };
};

/**
 * The review tracker of one leaf, which dispatch carries across the leaf's attempts. It gives
 * nothing, so no gate and no review, when the store cannot write agent briefs, the workspace
 * configures no valid reviewer, the ledger cannot be loaded, the node is not a leaf a builder
 * builds (existing software is pinned, not built), or the reviewer's filters leave the leaf out.
 */
export const leafReviews = async (
  context: AgentContext,
  target: Leaf,
  signal?: AbortSignal,
  review: typeof reviewLeaf = reviewLeaf,
): Promise<{ readonly reviews?: LeafReviews }> => {
  const { store } = context;
  const { workspace, node_id: nodeId } = target;
  if (store.writeAgentBrief === undefined) return {};
  const block = await reviewerBlock<unknown>(context, workspace, OPERATION);
  // The config file adapter has parsed the block already. A store that has not gets the defaults here, and a block that is no reviewer runs nothing.
  const parsed = reviewerConfigSchema.safeParse(block);
  if (!parsed.success) return {};
  const reviewer = parsed.data;
  const loaded = await loadInventionLedger(store, workspace, OPERATION);
  if (!loaded.ok) return {};
  const { nodes } = loaded.value;
  const decision = Object.hasOwn(nodes, nodeId)
    ? nodes[nodeId]?.decision
    : undefined;
  if (decision?.kind !== "buildable" || decision.existing !== undefined)
    return {};
  const leaf = { node_id: nodeId, estimated_loc: decision.estimated_loc };
  if (!reviewsLeaf(reviewer, leaf)) return {};
  const round: Round = (submitted, previous) =>
    review(context, reviewer, targetOf(target, submitted, previous), signal);
  return { reviews: tracked(round, signal) };
};

/** Write the record of a recorded leaf's reviews as `.ia/briefs/review-<id>.md`; the reason when it could not be written. */
const writeRecord = async (
  context: AgentContext,
  workspace: string,
  nodeId: string,
  review: LeafReview,
): Promise<string | undefined> => {
  const { writeAgentBrief } = context.store;
  if (writeAgentBrief === undefined)
    return "This store cannot write agent briefs.";
  const name = `review-${nodeId}`;
  const text = reviewRecord(nodeId, review);
  try {
    const written = await writeAgentBrief(workspace, name, text, OPERATION);
    return written.ok ? undefined : messageOf(written.error);
  } catch (cause: unknown) {
    return cause instanceof Error ? cause.message : String(cause);
  }
};

/**
 * The outcome of a leaf with what its reviews found and cost. The build of a passed leaf was
 * recorded, so its record is written beside the briefs; a record that cannot be written becomes a
 * note of the review, never an error. Without a tracker, or before its first round, the outcome
 * comes back as it is.
 */
export const withLeafReview = async <Outcome extends Reviewable>(
  context: AgentContext,
  job: { readonly workspace: string; readonly reviews?: LeafReviews },
  outcome: Outcome,
): Promise<Outcome & { readonly review?: LeafReview }> => {
  const review = job.reviews?.result();
  if (review === undefined) return outcome;
  if (!outcome.passed) return { ...outcome, review };
  const failed = await writeRecord(
    context,
    job.workspace,
    outcome.node_id,
    review,
  );
  if (failed === undefined) return { ...outcome, review };
  const note = `The review record could not be written: ${reasonOf(failed)}`;
  return { ...outcome, review: withReviewNote(review, note) };
};
