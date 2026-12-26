import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { DEFAULT_PLANNER_MODEL } from "../../domain/invention/inventionModels.js";
import type { RunFault } from "../../domain/invention/inventionRunFault.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { clearRunFault, runFaultOfRun } from "./InventionRunFaults.js";
import {
  couldNotStart,
  cut,
  messageOf,
  type RunResult,
} from "./InventionRunStart.js";
import type { InventionWorkspaceConfig } from "./InventionStorePorts.js";

/** Which answer a preset reviewer must give: review findings or a completeness map. */
export type ReviewerAnswerKind = "review" | "completeness";

/** Store port for the briefs of read-only agents; a brief name is never a node id or `plan-<node>`. Members are plain functions, safe to detach. */
export interface InventionAgentStore {
  /** Write an agent brief to `.ia/briefs/<name>.md`; returns the file's absolute path. */
  readonly writeAgentBrief?: (
    workspace: string,
    name: string,
    text: string,
    operation: string,
  ) => Promise<Result<string, AnalysisError>>;
  /** Read and remove `.ia/briefs/<name>.answer.json`, the agent's long answer; null when absent. */
  readonly takeAgentAnswer?: (
    workspace: string,
    name: string,
    operation: string,
  ) => Promise<Result<string | null, AnalysisError>>;
  /** Read and remove `.ia/briefs/<name>.cost.json`, the spend of the run on that brief; null when absent. */
  readonly takeAgentCost?: (
    workspace: string,
    name: string,
    operation: string,
  ) => Promise<Result<InventionSpend | null, AnalysisError>>;
}

/** Probe port that expands the reviewer preset into the command that runs it. */
export interface InventionAgentProbe {
  /** The reviewer command for a preset, a model and an answer kind; the brief path is appended to it. */
  readonly reviewerPreset?: (
    preset: "claude",
    model: string,
    options: {
      readonly answer: ReviewerAnswerKind;
      readonly maxRunUsd?: number;
    },
  ) => string[];
}

/** A service context whose store and probe carry the agent ports; every `InventionServiceContext` is one once its ports extend them. */
export type AgentContext = InventionServiceContext & {
  readonly store: InventionAgentStore;
  readonly probe: InventionAgentProbe;
};

/** Which agent run to make: where, under which brief name, on which brief, with which command. */
export interface AgentRun {
  readonly workspace: string;
  /** The brief name, such as `review-1.2-contract`; two runs in flight must not share one. */
  readonly name: string;
  readonly brief: string;
  /** The command (no shell); the brief path is appended to it. */
  readonly command: readonly string[];
  readonly timeoutMs: number;
  /** True when `command` is a preset, which writes a cost once claude answered. */
  readonly preset: boolean;
  readonly operation: string;
}

/** One agent run: its answer or why it failed, its spend when it reported one, and why it could not start. */
export interface AgentAnswer {
  readonly answer: Result<string, string>;
  readonly spend?: InventionSpend;
  readonly notStarted?: string;
  readonly fault?: RunFault;
}

/** The reviewer fields of `.ia/config.json` that choose its command. */
interface ReviewerChoice {
  readonly command?: readonly string[];
  readonly preset?: "claude";
  readonly model?: string;
  readonly max_run_usd?: number;
}

const NO_COMMAND =
  "The reviewer has no command; declare command or preset in .ia/config.json.";

/** A reviewer or critic can report a fault without presenting a verdict on its subject. */
export const agentFaultReason = (fault: RunFault): string =>
  [
    `The agent run stalled (${fault.class}).`,
    fault.retry_at === undefined ? undefined : `Retry after ${fault.retry_at}.`,
    fault.detail,
  ]
    .filter((part) => part !== undefined)
    .join(" ");

const unexpected = (cause: unknown): Result<never, string> =>
  err(
    `The agent could not run: ${cause instanceof Error ? cause.message : String(cause)}`.trimEnd(),
  );

/** The output tail of a run that exited with zero, else why the run failed. */
const outcomeOf = (ran: RunResult): Result<string, string> => {
  if (!ran.ok)
    return err(`The agent could not run: ${messageOf(ran.error)}`.trimEnd());
  const { exit_code, timed_out, output_tail } = ran.value;
  const tail = cut(output_tail);
  if (timed_out) return err(`The agent timed out.\n${tail}`.trimEnd());
  return exit_code === 0
    ? ok(output_tail)
    : err(`The agent exited with ${exit_code}.\n${tail}`.trimEnd());
};

const attempt = async (
  context: AgentContext,
  run: AgentRun,
  signal: AbortSignal | undefined,
): Promise<AgentAnswer> => {
  const { workspace, name, operation } = run;
  const { writeAgentBrief, takeAgentAnswer, takeAgentCost } = context.store;
  if (writeAgentBrief === undefined)
    return { answer: err("This store cannot write agent briefs.") };
  // Files an earlier run of this name left behind are not this run's answer or cost.
  await takeAgentAnswer?.(workspace, name, operation);
  await takeAgentCost?.(workspace, name, operation);
  const written = await writeAgentBrief(workspace, name, run.brief, operation);
  if (!written.ok) return { answer: err(messageOf(written.error)) };
  // The shared fault port also accepts planner and builder names. Validate the agent name first.
  const at = { workspace, briefId: name, operation };
  const stale = await clearRunFault(context, at);
  if (stale !== undefined) return { answer: err(stale), notStarted: stale };
  const execution = await Promise.resolve()
    .then(() =>
      context.probe.runTest(
        workspace,
        [...run.command, written.value],
        run.timeoutMs,
        signal,
      ),
    )
    .then((ran) => ok(ran), unexpected);
  const taken = await takeAgentCost?.(workspace, name, operation).catch(
    () => undefined,
  );
  const paid =
    taken?.ok === true && taken.value !== null ? { spend: taken.value } : {};
  if (!execution.ok) return { answer: execution, ...paid };
  const ran = execution.value;
  const fault = await runFaultOfRun(context, at, ran);
  const outcome = outcomeOf(ran);
  if (fault !== undefined) return { answer: outcome, fault, ...paid };
  const notStarted = couldNotStart(ran, {
    preset: run.preset,
    // A store that keeps no costs cannot say claude never answered.
    costed: paid.spend !== undefined || takeAgentCost === undefined,
  });
  if (!outcome.ok)
    return {
      answer: outcome,
      ...paid,
      ...(notStarted !== undefined && { notStarted }),
    };
  try {
    const file = await takeAgentAnswer?.(workspace, name, operation);
    const text = file?.ok === true ? file.value : null;
    return { answer: text === null ? outcome : ok(text), ...paid };
  } catch (cause: unknown) {
    return { answer: unexpected(cause), ...paid };
  }
};

/**
 * Write the brief under its name, run the command on it once, and take back the answer (the answer
 * file when the agent wrote one, else the output tail) and the cost. Files an earlier run of the
 * name left behind are dropped first. It never throws: a port that rejects becomes the answer's error.
 */
export const runAgent = async (
  context: AgentContext,
  run: AgentRun,
  signal?: AbortSignal,
): Promise<AgentAnswer> => {
  try {
    return await attempt(context, run, signal);
  } catch (cause: unknown) {
    return { answer: unexpected(cause) };
  }
};

const refuse = (operation: string, userMessage: string) => {
  const options = { userMessage, conformsToInputContract: true };
  return err<AnalysisError>(new AnalysisInputError(operation, options));
};

/** The reviewer's command for one answer kind: an explicit command wins, else the preset the probe expands (with the run cap when set). */
export const reviewerCommand = (
  probe: InventionAgentProbe,
  reviewer: ReviewerChoice,
  answer: ReviewerAnswerKind,
  operation: string,
): Result<
  { readonly command: readonly string[]; readonly preset: boolean },
  AnalysisError
> => {
  if (reviewer.command !== undefined)
    return ok({ command: reviewer.command, preset: false });
  const { preset, max_run_usd: maxRunUsd } = reviewer;
  if (preset === undefined) return refuse(operation, NO_COMMAND);
  const command = probe.reviewerPreset?.(
    preset,
    reviewer.model ?? DEFAULT_PLANNER_MODEL,
    { answer, ...(maxRunUsd !== undefined && { maxRunUsd }) },
  );
  const cannot = `This probe cannot expand the reviewer preset ${preset}.`;
  return command === undefined
    ? refuse(operation, cannot)
    : ok({ command, preset: true });
};

/** The `reviewer` block of `.ia/config.json`, typed by the caller; undefined when the store reads no config, the read fails or the block is absent. */
export const reviewerBlock = async <Reviewer>(
  context: AgentContext,
  workspace: string,
  operation: string,
): Promise<Reviewer | undefined> => {
  const config = await context.store.readConfig?.(workspace, operation);
  if (config === undefined || !config.ok) return undefined;
  // The config type names no `reviewer` field until the reviewer config item adds it.
  type Blocks = { readonly reviewer?: Reviewer };
  const blocks: Blocks = config.value as InventionWorkspaceConfig & Blocks;
  return blocks.reviewer;
};
