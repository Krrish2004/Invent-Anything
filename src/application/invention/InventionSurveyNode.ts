import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { failureLines } from "../../domain/invention/inventionFailureLines.js";
import type { RepeatPolicy } from "../../domain/invention/inventionFlake.js";
import type { InventionNode } from "../../domain/invention/inventionLedger.js";
import {
  isIgnored,
  type MutantSite,
  scoreWithIgnored,
} from "../../domain/invention/inventionMutationScore.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import type { SurveyInventionTestsInput } from "../../domain/invention/inventionSurveyRequests.js";
import { strengthenBrief } from "../../domain/invention/inventionStrengthenBrief.js";
import { ok, type Result } from "../../domain/result.js";
import type { InventionMutationRun } from "./InventionBuildChanges.js";
import { checkSourcePaths } from "./InventionBuildChecks.js";
import { testPassed } from "./InventionBuildVerdict.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  repeatPolicyOf,
  runRepeated,
  testLimitNow,
} from "./InventionRepeatRuns.js";
import type { NodeSurvey } from "./InventionSurveyResume.js";

const OPERATION = "survey_invention_tests";

type Request = SurveyInventionTestsInput;
type Survivors = NonNullable<InventionSurveyRow["survivors"]>;

/** A node's outcome with the survivors that go to the journal. */
export interface SurveyedNode extends NodeSurvey {
  readonly survivors: Survivors;
  /** The unconfirmed mutants, when a confirmation ran. */
  readonly unconfirmed?: Unconfirmed;
  /** Set when survivors still wait for a serial confirmation in the workspace. */
  readonly pending?: PendingConfirmation;
}

export type Unconfirmed = NonNullable<InventionSurveyRow["unconfirmed"]>;

/** What a serial confirmation needs to finish a node. */
export interface PendingConfirmation {
  readonly node: InventionNode;
  readonly run: InventionMutationRun;
  readonly files: readonly string[];
  readonly timeoutMs: number;
}

/** The run with ignored survivors left out of the score and the survivors. */
const withoutIgnored = (
  run: InventionMutationRun,
  ignore: readonly MutantSite[],
): InventionMutationRun => {
  const { mutants, killed } = scoreWithIgnored(run, ignore);
  return {
    mutants,
    killed,
    survivors: run.survivors.filter((s) => !isIgnored(s, ignore)),
  };
};

/**
 * Why the unmutated tests fail (the lines naming the failing tests, a timeout or the run error),
 * or undefined when they pass. A run that fails after a cancellation is the error itself, so a
 * cancelled baseline is never reported as failing tests.
 */
const unmutatedFailure = async (
  context: InventionServiceContext,
  root: string,
  test: {
    readonly command: readonly string[];
    readonly policy: RepeatPolicy;
    readonly timeoutMs: number;
  },
  signal?: AbortSignal,
): Promise<Result<string | undefined, AnalysisError>> => {
  const run = await runRepeated(
    (aborted) =>
      context.probe.runTest(root, test.command, test.timeoutMs, aborted),
    { ...test, operation: OPERATION },
    signal,
  );
  if (!run.ok)
    return signal?.aborted === true
      ? run
      : ok(run.error.userMessage ?? run.error.message);
  if (run.value.timed_out) return ok(`timed out after ${test.timeoutMs} ms`);
  if (testPassed(run.value)) return ok(undefined);
  return ok(failureLines(run.value.output_tail));
};

/** The workspace's test files, or undefined when the probe cannot list them. */
const listedTests = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<readonly string[] | undefined> => {
  const listed = await context.probe.listTests?.(workspace, OPERATION);
  return listed?.ok === true ? listed.value : undefined;
};

/** Mutation-check one node's recorded files and test command inside `root`; a weak node gets a strengthen brief. */
export const surveyNode = async (
  context: InventionServiceContext,
  request: Request,
  node: InventionNode,
  scope: {
    readonly root: string;
    readonly signal?: AbortSignal;
    /** Leave survivors pending a serial confirmation in the workspace. */
    readonly confirm?: boolean;
  },
): Promise<Result<SurveyedNode, AnalysisError>> => {
  const { root, signal } = scope;
  const id = node.node_id;
  const build = node.build;
  const mutationCheck = context.probe.mutationCheck;
  if (build === null || mutationCheck === undefined)
    return ok({
      row: { node_id: id, mutants: 0, killed: 0, score: null, weak: true },
      brief: null,
      limitations: [],
      survivors: [],
    });
  const files = checkSourcePaths(
    build.files,
    build.test_files.map(({ path }) => path),
  );
  const command = build.test_command;
  const at = { workspace: request.workspace, operation: OPERATION };
  const repeat = await repeatPolicyOf(context, { ...at, command });
  if (!repeat.ok) return repeat;
  const timeoutMs = await testLimitNow(context, {
    ...at,
    ...(build.duration_ms !== undefined && { recordedMs: build.duration_ms }),
  });
  // A mutant counts as killed when the tests fail, so the tests must pass without one first.
  const failure = await unmutatedFailure(
    context,
    root,
    { command, policy: repeat.value, timeoutMs },
    signal,
  );
  if (!failure.ok) return failure;
  if (failure.value !== undefined)
    return ok({
      row: { node_id: id, mutants: 0, killed: 0, score: null, weak: true },
      brief: null,
      limitations: [
        `Node ${id}'s tests fail without any mutant, so no score is given; rebuild it first. ${failure.value}`,
      ],
      survivors: [],
    });
  const run = await mutationCheck.call(
    context.probe,
    root,
    files,
    build.test_command,
    {
      timeoutMs,
      maxMutants: request.max_mutants,
      ...(signal === undefined ? {} : { signal }),
    },
  );
  if (!run.ok) return run;
  const counted = withoutIgnored(run.value, request.ignore ?? []);
  const workspaceTests =
    counted.survivors.length === 0
      ? undefined
      : await listedTests(context, request.workspace);
  const outcome = nodeOutcome({
    node,
    request,
    run: counted,
    files,
    ...(workspaceTests === undefined ? {} : { workspaceTests }),
  });
  return ok(
    scope.confirm === true && counted.survivors.length > 0
      ? { ...outcome, pending: { node, run: counted, files, timeoutMs } }
      : outcome,
  );
};

/** The row, brief and journal survivors of a node from its run; `unconfirmed` mutants count as killed. */
export const nodeOutcome = (input: {
  readonly node: InventionNode;
  readonly request: Request;
  readonly run: InventionMutationRun;
  readonly files: readonly string[];
  readonly unconfirmed?: Unconfirmed;
  readonly workspaceTests?: readonly string[];
}): SurveyedNode => {
  const { node, request, run, files } = input;
  const unconfirmed = input.unconfirmed ?? [];
  const counted = { ...run, killed: run.killed + unconfirmed.length };
  const score = counted.mutants === 0 ? null : counted.killed / counted.mutants;
  return {
    row: {
      node_id: node.node_id,
      mutants: counted.mutants,
      killed: counted.killed,
      score,
      weak: score !== null && score < request.min_score,
      ...(unconfirmed.length > 0 && { unconfirmed }),
    },
    brief: strengthenBrief(
      {
        node_id: node.node_id,
        title: node.title,
        files,
        test_files: node.build?.test_files.map((file) => file.path) ?? [],
        ...(input.workspaceTests === undefined
          ? {}
          : { workspace_tests: input.workspaceTests }),
      },
      counted,
      request.min_score,
    ),
    limitations: [],
    survivors: counted.survivors.map(
      ({ file, line, operator, column, original, replacement }) => ({
        file,
        line,
        operator,
        ...(column === undefined ? {} : { column }),
        ...(original === undefined ? {} : { original }),
        ...(replacement === undefined ? {} : { replacement }),
      }),
    ),
    ...(unconfirmed.length > 0 && { unconfirmed }),
  };
};
