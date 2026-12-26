import { architectureDesignOf } from "./InventionArchitectureGate.js";
import { claimInWorkspace } from "./InventionClaimWorkflow.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { loadInventionLedger } from "./InventionServiceSupport.js";
import type {
  Builder,
  DispatchTarget,
  LeafOutcome,
} from "./InventionDispatchTypes.js";
import { submission, type Job } from "./InventionDispatchJob.js";
import {
  builderCommand,
  messageOf as message,
} from "./InventionDispatchRun.js";
import { pinnedOutcome } from "./InventionDispatchFault.js";
import {
  claimTtl,
  plannedFiles,
  refused,
  release,
} from "./InventionDispatchSupport.js";
import { runDispatchAttempts } from "./InventionDispatchAttempts.js";
import { dispatchBrief } from "./InventionDispatchBrief.js";
import { resolveTests } from "./InventionTestResolution.js";
import { leafReviews, withLeafReview } from "./InventionReviewGate.js";
import { testLimitNow } from "./InventionRepeatRuns.js";

const OPERATION = "dispatch_invention";

const outcomeOf = async (
  context: InventionServiceContext,
  target: Job,
  signal?: AbortSignal,
): Promise<LeafOutcome> => {
  const loaded = await loadInventionLedger(
    context.store,
    target.workspace,
    OPERATION,
  );
  if (!loaded.ok) return refused(target.node_id, message(loaded.error));
  const expectedDesign = architectureDesignOf(loaded.value, target.node_id);
  const job =
    expectedDesign === undefined ? target : { ...target, expectedDesign };
  const node = loaded.value.nodes[job.node_id];
  const decision = node?.decision;
  if (decision?.kind === "buildable" && decision.existing !== undefined)
    return pinnedOutcome(
      job,
      await submitBuildInWorkspace(context, submission(job, [], false), signal),
    );
  const files = plannedFiles(loaded.value, job.node_id);
  if (files.length === 0)
    return refused(
      job.node_id,
      `Node ${job.node_id} plans no files; decide it again with files.`,
    );
  const resolved = await resolveTests(
    context,
    loaded.value,
    { workspace: job.workspace, node_id: job.node_id },
    OPERATION,
  );
  const testFirst = !resolved.ok;
  const brief = await dispatchBrief(context, loaded.value, job, {
    files,
    testFirst,
  });
  if (!brief.ok) return refused(job.node_id, brief.error.message);
  return runDispatchAttempts(
    context,
    job,
    {
      brief: brief.value,
      files,
      tests: resolved.ok ? resolved.value.test_files : [],
      testFirst,
      ...(decision?.kind === "buildable" && { loc: decision.estimated_loc }),
      ...(decision?.kind === "buildable" &&
        decision.test_command !== undefined && {
          testCommand: decision.test_command,
        }),
    },
    signal,
  );
};

/** Claim one leaf, run the builder on its brief up to `attempts` times, submit, and release the claim unless it passed. */
export const dispatchLeaf = async (
  context: InventionServiceContext,
  target: DispatchTarget,
  builder: Builder,
  signal?: AbortSignal,
): Promise<LeafOutcome> => {
  const resolved = builderCommand(context.probe, builder);
  if (!resolved.ok) return refused(target.node_id, message(resolved.error));
  const at = { workspace: target.workspace, operation: OPERATION };
  const submitTimeoutMs = await testLimitNow(context, at);
  const claimed = await claimInWorkspace(context, {
    workspace: target.workspace,
    agent: target.agent,
    node_id: target.node_id,
    release: false,
    ttl_ms: claimTtl(builder, submitTimeoutMs),
  });
  if (!claimed.ok) return refused(target.node_id, message(claimed.error));
  const reviews = await leafReviews(context, target, signal);
  const job: Job = {
    ...target,
    builder,
    command: resolved.value,
    submitTimeoutMs,
    ...reviews,
  };
  const built = await outcomeOf(context, job, signal);
  const outcome = await withLeafReview(context, job, built);
  if (!outcome.passed) await release(context, target);
  target.report?.(outcome.passed ? "passed" : "failed");
  return outcome;
};
