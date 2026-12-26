import { ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import { settled, takeCost, type Job } from "./InventionDispatchJob.js";
import {
  builderCommand,
  messageOf as message,
  runBuilder,
} from "./InventionDispatchRun.js";
import {
  failedOutcome,
  haltedOutcome,
  judgeAttempt,
} from "./InventionDispatchFault.js";
import { splitPlanned } from "./InventionDispatchSupport.js";
import type { AttemptCosts } from "./InventionDispatchCost.js";
import { modelUsed, smallModelFor } from "./InventionDispatchModel.js";
import { trackAttemptFiles } from "./InventionDispatchClean.js";
import { stalledOutcome } from "./InventionRunFaults.js";
import { attemptArchitectureBuildGate } from "./InventionArchitectureGate.js";

const OPERATION = "dispatch_invention";

/** The command and model attempt `n` runs: the small model when the builder routes this leaf to it. */
const commandOf = (
  context: InventionServiceContext,
  job: Job,
  loc: number | undefined,
  n: number,
) => {
  const small = smallModelFor(job.builder, { estimated_loc: loc }, n);
  const built =
    small === undefined
      ? undefined
      : builderCommand(context.probe, job.builder, small);
  return {
    command: built?.ok ? built.value : job.command,
    used: modelUsed(job.builder, small),
  };
};

const runAttempt = async (
  context: InventionServiceContext,
  job: Job,
  attempt: {
    readonly briefPath: string;
    readonly number: number;
    readonly loc: number | undefined;
  },
  signal?: AbortSignal,
) => {
  const { briefPath, number, loc } = attempt;
  const { workspace, node_id } = job;
  const ready = await attemptArchitectureBuildGate(
    context.store,
    workspace,
    OPERATION,
    job.expectedDesign,
  );
  if (!ready.ok) return ready;
  const { command, used } = commandOf(context, job, loc, number);
  job.report?.("attempt");
  const ran = await runBuilder(
    context,
    { workspace, node_id, attempt: number },
    { command, briefPath, timeoutMs: job.builder.timeout_ms },
    signal,
  );
  return ok({ ran, used });
};

export const runDispatchAttempts = async (
  context: InventionServiceContext,
  job: Job,
  plan: {
    readonly brief: string;
    readonly files: readonly string[];
    readonly tests: readonly string[];
    readonly testFirst: boolean;
    readonly loc?: number;
    readonly testCommand?: readonly string[];
  },
  signal?: AbortSignal,
): Promise<LeafOutcome> => {
  const { store } = context;
  let brief = plan.brief;
  let reason = "";
  let log: string | undefined;
  let costs: AttemptCosts = {};
  await store.takeRunCost?.(job.workspace, job.node_id, OPERATION);
  await store.takeRunFault?.(job.workspace, job.node_id, OPERATION);
  const files = await trackAttemptFiles(
    context,
    job,
    plan.files,
    plan.testCommand,
  );
  const parts = splitPlanned(plan.files, plan.tests);
  let text: string | undefined;
  const models: string[] = [];
  let attemptsRun = 0;
  let fault = false;
  for (let n = 1; n <= job.builder.attempts; n += 1) {
    const written = await store.writeBrief?.(
      job.workspace,
      job.node_id,
      brief,
      OPERATION,
    );
    if (written === undefined || !written.ok)
      return settled(
        job,
        n - 1,
        {
          passed: false,
          reason:
            written?.ok === false ? message(written.error) : "No brief store.",
        },
        { costs, models },
      );
    if (n > 1 && !(await files.canRetry())) break;
    const attempt = await runAttempt(
      context,
      job,
      {
        briefPath: written.value,
        number: n,
        loc: plan.loc,
      },
      signal,
    );
    if (!attempt.ok) {
      reason = message(attempt.error);
      break;
    }
    const { ran, used } = attempt.value;
    if (used !== undefined) models.push(used);
    log = ran.log ?? log;
    text = ran.text ?? text;
    await files.afterAttempt();
    const taken = await takeCost(context, job, { ran, costs, used });
    ({ costs } = taken);
    const seen = { costs, models, log };
    const halted = await haltedOutcome(
      context,
      job,
      { ran: ran.result, notStarted: taken.notStarted, attempts: n - 1 },
      seen,
    );
    if (halted !== undefined) return halted;
    attemptsRun = n;
    const last = n === job.builder.attempts;
    const judged = await judgeAttempt(
      context,
      job,
      { failed: ran.failed, parts, testFirst: plan.testFirst, last },
      signal,
    );
    const { failed } = judged;
    if (failed === null) return settled(job, n, { passed: true }, seen);
    if (judged.stalled !== undefined)
      return stalledOutcome(job, n, judged.stalled, seen);
    reason = failed;
    if (judged.fault) {
      fault = true;
      break;
    }
    brief = `${brief}\n\n## Attempt ${n} failed\n\n${failed}`;
  }
  return failedOutcome(
    job,
    files,
    { attempts: attemptsRun, fault, reason, text },
    { costs, models, log },
  );
};
