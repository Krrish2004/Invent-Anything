import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import {
  flakyIssue,
  flakyMessage,
  parseRepeatFile,
  repeatFileOf,
  repeatPolicyFor,
  repeatVerdict,
  type RepeatPolicy,
} from "../../domain/invention/inventionFlake.js";
import {
  loadStretch,
  suiteLimitFor,
  testLimitsOf,
  timeLimitFor,
  type TestLimitsConfig,
} from "../../domain/invention/inventionTimeLimits.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import { testPassed } from "./InventionBuildVerdict.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { RunResult } from "./InventionRunStart.js";
import type { InventionWorkspaceConfig } from "./InventionStorePorts.js";

/** The operation the errors of a repeated run name: the one the test command adapter names. */
const OPERATION = "submit_invention_build";

/** The probe ports this file reads, for `InventionBuildProbe` to extend: without `loadAverage` no limit is stretched, and without `readSideFile` no repeat file is read. */
export interface InventionFlakePorts {
  readonly runTest: (
    workspace: string,
    command: readonly string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<Result<InventionTestRun, AnalysisError>>;
  /** The machine's load average of the last minute and its CPU count. */
  readonly loadAverage?: () => Promise<{
    readonly load: number | undefined;
    readonly cpus: number;
  }>;
  /** The text of a small file of the workspace; undefined when the file does not exist. */
  readonly readSideFile?: (
    workspace: string,
    path: string,
    operation: string,
  ) => Promise<Result<string | undefined, AnalysisError>>;
}

/** The refusal of a test command that passed and failed on unchanged files; its issue marks it for `isFlakyRefusal`. */
const flakyRefusal = (
  operation: string,
  command: readonly string[],
  history: readonly boolean[],
): AnalysisError =>
  new AnalysisInputError(
    operation,
    {
      userMessage: flakyMessage(command, history),
      conformsToInputContract: true,
    },
    [flakyIssue],
  );

/**
 * Run one test command until the repeat policy gives a verdict; each call of `run` is one run of
 * the command, on unchanged files. With one pass and no retry that is a single call, whose result
 * is returned as it is. A pass gives the last run, with `duration_ms` summed over all runs. A
 * failure gives the first failing run as it is. A history with a pass and a failure gives the
 * flaky refusal: nothing is recorded, and no rerun fixes it. A run that is an error result ends
 * the loop at once with that error; so does an aborted signal while the verdict is still open,
 * with a cancellation, so that a cancelled call never records fewer passes than the policy asks.
 */
export const runRepeated = async (
  run: (signal?: AbortSignal) => Promise<RunResult>,
  about: {
    readonly command: readonly string[];
    readonly policy: RepeatPolicy;
    readonly operation?: string;
  },
  signal?: AbortSignal,
): Promise<RunResult> => {
  if (about.policy.passes === 1 && about.policy.retries === 0)
    return run(signal);
  const history: boolean[] = [];
  const operation = about.operation ?? OPERATION;
  let firstFailure: RunResult | undefined;
  let spentMs = 0;
  while (signal?.aborted !== true) {
    const ran = await run(signal);
    if (!ran.ok) return ran;
    // A batch projects a single report. Reading it again would yield no new observation.
    if (ran.value.batched === true) return ran;
    const passed = testPassed(ran.value);
    history.push(passed);
    spentMs += ran.value.duration_ms;
    if (!passed) firstFailure ??= ran;
    const verdict = repeatVerdict(history, about.policy);
    if (verdict === "pass") return ok({ ...ran.value, duration_ms: spentMs });
    if (verdict === "fail") return firstFailure ?? ran;
    if (verdict === "flaky")
      return err(flakyRefusal(operation, about.command, history));
  }
  return err(
    new AnalysisCancelledError(operation, {
      cause: signal?.reason,
      userMessage: "The test command was cancelled before reaching a verdict.",
    }),
  );
};

/** An absent block keeps the existing execution policy. */
const limitsConfigOf = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
): Promise<TestLimitsConfig | undefined> => {
  const config = await context.store.readConfig?.(workspace, operation);
  return config?.ok === true ? config.value.test_limits : undefined;
};

const settingsOf = (config: TestLimitsConfig | undefined) => {
  const { bootRepeat, retries } = testLimitsOf(config);
  return { bootRepeat, retries: config === undefined ? 0 : retries };
};

/** The stretch for the machine's load now; 1 when the probe has no `loadAverage` port or the port fails. */
const stretchNow = async (
  context: InventionServiceContext,
): Promise<number> => {
  const { loadAverage } = context.probe;
  if (loadAverage === undefined) return 1;
  try {
    const { load, cpus } = await loadAverage();
    return loadStretch(load, cpus);
  } catch {
    return 1;
  }
};

/** One pass and no retry unless the workspace configures a test policy. */
export const repeatSettings = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
): Promise<{ readonly bootRepeat: number; readonly retries: number }> => {
  return settingsOf(await limitsConfigOf(context, workspace, operation));
};

/**
 * The repeat policy of a test command in a workspace: `repeatPolicyFor` over the config's
 * settings and, for a command that runs one boot test, the number in its
 * `tests/boot_<name>.repeat` when the probe can read side files and the file exists. A repeat
 * file that does not parse is a refusal with the parser's message, never a silent default.
 */
export const repeatPolicyOf = async (
  context: InventionServiceContext,
  at: {
    readonly workspace: string;
    readonly operation: string;
    readonly command: readonly string[];
  },
  config?: InventionWorkspaceConfig,
): Promise<Result<RepeatPolicy, AnalysisError>> => {
  const { workspace, operation, command } = at;
  const settings =
    config === undefined
      ? await repeatSettings(context, workspace, operation)
      : settingsOf(config.test_limits);
  const file = repeatFileOf(command);
  const { readSideFile } = context.probe;
  if (file === undefined || readSideFile === undefined)
    return ok(repeatPolicyFor(command, settings));
  const text = await readSideFile(workspace, file, operation);
  if (!text.ok) return text;
  if (text.value === undefined) return ok(repeatPolicyFor(command, settings));
  const passes = parseRepeatFile(text.value, file);
  if (passes.ok) return ok(repeatPolicyFor(command, settings, passes.value));
  return err(
    new AnalysisInputError(operation, {
      userMessage: `The repeat file of the boot test is not valid: ${passes.error}`,
      conformsToInputContract: true,
    }),
  );
};

/** The time limit of one run of a node's test command now, in milliseconds: `timeLimitFor` over the config's limits, the node's recorded duration when the caller has one, and the stretch for the machine's load. */
export const testLimitNow = async (
  context: InventionServiceContext,
  at: {
    readonly workspace: string;
    readonly operation: string;
    readonly recordedMs?: number;
  },
): Promise<number> => {
  const config = await limitsConfigOf(context, at.workspace, at.operation);
  const limits = testLimitsOf(config);
  if (config === undefined) return limits.testTimeoutMs;
  return timeLimitFor({
    ...(at.recordedMs !== undefined && { recordedMs: at.recordedMs }),
    baseMs: limits.testTimeoutMs,
    factor: limits.factor,
    stretch: await stretchNow(context),
  });
};

/** The time limit of the whole-suite run now, in milliseconds: `suiteLimitFor` over the workspace's ledger, or the configured suite limit times the stretch when there is no ledger to read. */
export const suiteLimitNow = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
  config?: InventionWorkspaceConfig,
): Promise<number> => {
  const block =
    config === undefined
      ? await limitsConfigOf(context, workspace, operation)
      : config.test_limits;
  const limits = testLimitsOf(block);
  if (block === undefined) return limits.suiteTimeoutMs;
  const stretch = await stretchNow(context);
  const read = await context.store.read(workspace, operation);
  if (read.ok && read.value !== null)
    return suiteLimitFor(read.value, limits, stretch);
  return timeLimitFor({ baseMs: limits.suiteTimeoutMs, factor: 1, stretch });
};
