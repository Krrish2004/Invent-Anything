import type { Stalled } from "../../domain/invention/inventionRunFault.js";
import {
  architectureDesignOf,
  attemptArchitectureBuildGate,
} from "./InventionArchitectureGate.js";
import { addAttemptCost, type AttemptCosts } from "./InventionDispatchCost.js";
import { modelUsed } from "./InventionDispatchModel.js";
import type { HardenRun } from "./InventionHardenLeaf.js";
import {
  judgeStrengthening,
  type Strengthening,
} from "./InventionHardenLeafAttempt.js";
import {
  BUILDER_BUDGET_REACHED,
  builderBudgetReached,
} from "./InventionHardenLeafBudget.js";
import {
  clearRunFault,
  runFaultOfRun,
  stalledFields,
} from "./InventionRunFaults.js";
import {
  couldNotStart,
  messageOf,
  type RunResult,
} from "./InventionRunStart.js";

const OPERATION = "harden_invention";
export const HARDEN_CANCELLED = "The run was cancelled.";

/** What the attempts spent, and what IA put back and removed after them. */
export interface HardenAttemptTally {
  attempts: number;
  costs: AttemptCosts;
  readonly restored: Set<string>;
  readonly removed: Set<string>;
}

/** How the attempts ended: why the leaf was not strengthened (null when it was). */
export interface HardenAttemptsEnd {
  readonly failed: string | null;
  readonly notStarted?: true;
  readonly stalled?: Stalled;
}

/** What the next attempt's brief says of a failed one: why it failed, and what IA undid. */
const noteOf = (judged: Strengthening): string => {
  const { restored, removed } = judged;
  const lines = [judged.failed ?? ""];
  if (restored.length > 0)
    lines.push(`IA restored source files you changed: ${restored.join(", ")}`);
  if (removed.length > 0)
    lines.push(
      `IA removed files that are not tests of this leaf: ${removed.join(", ")}`,
    );
  return lines.join("\n");
};

/**
 * Judge each attempt and carry its failure into the next brief. Update the
 * caller's tally so final cleanup can still report spend if an attempt throws.
 */
export const runHardenAttempts = async (
  run: HardenRun,
  tally: HardenAttemptTally,
): Promise<HardenAttemptsEnd> => {
  const { context, job, signal } = run;
  const design = architectureDesignOf(run.original, job.node_id);
  const used = modelUsed(job.builder, undefined);
  const at = {
    workspace: job.workspace,
    briefId: job.node_id,
    operation: OPERATION,
  };
  let text = run.text;
  let failed = "The builder configuration allows no attempt.";
  for (let n = 1; n <= job.builder.attempts; n += 1) {
    if (signal?.aborted === true) return { failed: HARDEN_CANCELLED };
    if (builderBudgetReached(job.budget, tally.costs.spend))
      return { failed: BUILDER_BUDGET_REACHED };
    const stale = await clearRunFault(context, at);
    if (stale !== undefined) return { failed: stale, notStarted: true };
    const written = await run.writeBrief(
      job.workspace,
      job.node_id,
      text,
      OPERATION,
    );
    if (!written.ok) return { failed: messageOf(written.error) };
    const ready = await attemptArchitectureBuildGate(
      context.store,
      job.workspace,
      OPERATION,
      design,
    );
    if (!ready.ok) return { failed: messageOf(ready.error) };
    // Not runBuilder: it would overwrite the leaf's build logs.
    const before = tally.costs;
    let ran: RunResult;
    try {
      ran = await context.probe.runTest(
        job.workspace,
        [...job.command, written.value],
        job.builder.timeout_ms,
        signal,
      );
    } finally {
      tally.costs = await addAttemptCost(context, job, before, used);
    }
    const fault = await runFaultOfRun(context, at, ran);
    if (
      signal?.aborted ||
      (!ran.ok && ran.error._tag === "AnalysisCancelledError")
    )
      return { failed: HARDEN_CANCELLED };
    if (fault !== undefined) {
      const { reason, stalled } = stalledFields(job.node_id, fault);
      return { failed: reason, stalled };
    }
    const stalled = couldNotStart(ran, {
      preset: job.builder.command === undefined && used !== undefined,
      // A store that keeps no costs cannot say claude never answered.
      costed: tally.costs !== before || context.store.takeRunCost === undefined,
    });
    if (stalled !== undefined)
      return {
        failed: `The builder could not start: ${stalled}`,
        notStarted: true,
      };
    tally.attempts = n;
    const judged = await judgeStrengthening(run, ran);
    for (const path of judged.restored) tally.restored.add(path);
    for (const path of judged.removed) tally.removed.add(path);
    if (judged.failed === null || judged.halt === true)
      return { failed: judged.failed };
    failed = judged.failed;
    text = `${text}\n\n## Attempt ${n} failed\n\n${noteOf(judged)}`;
  }
  return { failed };
};
