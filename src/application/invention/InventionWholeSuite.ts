import { failureLines } from "../../domain/invention/inventionFailureLines.js";
import { ok } from "../../domain/result.js";
import { testPassed } from "./InventionBuildVerdict.js";
import { recordBuildDefects } from "./InventionDefectsBuild.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { suiteLimitNow } from "./InventionRepeatRuns.js";
import { exclusive } from "./InventionServiceSupport.js";

const TAIL_CHARS = 2000;

/** What one run of the workspace's whole test suite reported. */
export interface WholeSuite {
  readonly passed: boolean;
  readonly exit_code: number;
  readonly output_tail: string;
}

/** The end of the output, where runners print their summary of failures, at most `TAIL_CHARS` characters. */
const tailOf = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.slice(Math.max(0, trimmed.length - TAIL_CHARS)).trimStart();
};

/** The limitation line for a failed whole-suite run: the lines naming the failing tests, else the end of the output. */
export const wholeSuiteLimitation = (suite: WholeSuite): string =>
  `The whole test suite failed (${suite.exit_code}): ${failureLines(suite.output_tail)}`;

/**
 * Run the workspace's test runner command once over everything, with no file arguments.
 * Undefined when the workspace has no test runner command. A command that cannot run or times out is a failure.
 */
export const runWholeSuite = async (
  context: InventionServiceContext,
  workspace: string,
  operation: string,
  signal?: AbortSignal,
): Promise<WholeSuite | undefined> => {
  const config = await context.store.readConfig?.(workspace, operation);
  if (config?.ok !== true) return undefined;
  const command = config.value.test_runner?.command;
  if (command === undefined || command.length === 0) return undefined;
  const timeoutMs = await suiteLimitNow(
    context,
    workspace,
    operation,
    config.value,
  );
  const ran = await context.probe.runTest(
    workspace,
    command,
    timeoutMs,
    signal,
  );
  if (!ran.ok)
    return {
      passed: false,
      exit_code: -1,
      output_tail: tailOf(ran.error.userMessage ?? ran.error.message),
    };
  const { timed_out, output_tail } = ran.value;
  const exit_code = ran.value.exit_code ?? -1;
  return {
    passed: testPassed(ran.value),
    exit_code,
    output_tail: tailOf(
      timed_out
        ? `${output_tail}\ntimed out after ${timeoutMs} ms`
        : output_tail,
    ),
  };
};

/** The result field and limitation for one whole-suite run, made only when the invention is complete; both empty when it passed, was not run or no runner exists. */
export const wholeSuiteReport = async (
  context: InventionServiceContext,
  scope: { readonly workspace: string; readonly complete: boolean },
  operation: string,
  signal?: AbortSignal,
): Promise<{
  readonly fields: { readonly whole_suite?: WholeSuite };
  readonly limitations: readonly string[];
}> => {
  const suite = scope.complete
    ? await runWholeSuite(context, scope.workspace, operation, signal)
    : undefined;
  if (suite === undefined) return { fields: {}, limitations: [] };
  if (signal?.aborted)
    return {
      fields: {},
      limitations: ["The run was cancelled during the whole test suite."],
    };
  if (
    !suite.passed &&
    context.store.readDefects !== undefined &&
    context.store.appendDefects !== undefined
  ) {
    await exclusive(
      context.store,
      context.queue,
      { workspace: scope.workspace, operation },
      async () =>
        ok(
          await recordBuildDefects(context, {
            workspace: scope.workspace,
            passed: false,
            output: suite.output_tail,
          }),
        ),
    );
  }
  return {
    fields: { whole_suite: suite },
    limitations: suite.passed ? [] : [wholeSuiteLimitation(suite)],
  };
};
