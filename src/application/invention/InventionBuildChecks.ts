import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import { undeclaredImports } from "../../domain/invention/inventionBuild.js";
import type {
  InventionBuildFile,
  InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import { violation } from "../../domain/invention/inventionModel.js";
import type { InventionViolation } from "../../domain/invention/inventionModel.js";
import {
  isIgnored,
  scoreWithIgnored,
} from "../../domain/invention/inventionMutationScore.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { isLeafTestFile } from "../../domain/invention/inventionTestOnlyLeaf.js";

/** A submit request whose test command is known, given or resolved from the runner config. */
export type ResolvedBuildRequest = SubmitInventionBuildInput & {
  readonly test_command: readonly string[];
};
import { err, ok } from "../../domain/result.js";
import type { Result } from "../../domain/result.js";
import type {
  InventionBuildProbe,
  InventionMutationRun,
} from "./InventionBuildChanges.js";
import { completedTestExit } from "./InventionBuildVerdict.js";

const OPERATION = "submit_invention_build";

const refuse = (path: string, userMessage: string) => ({
  ok: false as const,
  error: new AnalysisInputError(OPERATION, { userMessage }, [
    { path: [path], reason: "invalid_value" },
  ]) as AnalysisError,
});

/** Measure the existing files this node edits by the lines added since the base commit. */
export const measureEdits = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: ResolvedBuildRequest,
): Promise<Result<readonly InventionBuildFile[], AnalysisError>> => {
  if (request.edited_files.length === 0) return ok([]);
  if (probe.measureEdits === undefined)
    return refuse("edited_files", "This IA cannot measure edits.");
  if (ledger.base_commit === undefined)
    return refuse(
      "edited_files",
      "The invention has no base commit, so edits cannot be measured. Start it inside a git work tree, or submit new files in files.",
    );
  return probe.measureEdits(
    request.workspace,
    request.edited_files,
    ledger.base_commit,
    OPERATION,
  );
};

/** Refuse a build whose implementation imports a file owned by a node outside its upstream set. */
export const auditImports = async (
  probe: InventionBuildProbe,
  ledger: InventionLedger,
  request: ResolvedBuildRequest,
  implementation: readonly InventionBuildFile[],
): Promise<Result<null, AnalysisError | InventionViolation>> => {
  if (probe.imports === undefined || implementation.length === 0)
    return ok(null);
  // A type-only import is erased at build time and orders nothing, like the layout that set the order.
  const scanned = await probe.imports(
    request.workspace,
    implementation.map((file) => file.path),
    OPERATION,
    { valueOnly: true },
  );
  if (!scanned.ok) return scanned;
  return undeclaredImports(ledger, request.node_id, scanned.value);
};

/**
 * Source paths eligible for red and mutation checks. Tests, boot inputs and
 * files recorded with the tests must retain their original contents.
 */
export const checkSourcePaths = (
  files: readonly InventionBuildFile[],
  testFiles: readonly string[],
): string[] =>
  files
    .map(({ path }) => path)
    .filter((path) => !isLeafTestFile(path) && !testFiles.includes(path));

/** With require_red, the tests must fail while the implementation is replaced by empty stubs. */
export const requireRed = async (
  probe: InventionBuildProbe,
  request: ResolvedBuildRequest,
  files: readonly InventionBuildFile[],
  signal?: AbortSignal,
): Promise<Result<null, AnalysisError | InventionViolation>> => {
  if (!request.require_red) return ok(null);
  const implementation = checkSourcePaths(files, request.test_files);
  if (implementation.length === 0)
    return refuse(
      "require_red",
      "require_red needs implementation files to replace with stubs; this build submits none.",
    );
  if (probe.redCheck === undefined)
    return refuse("require_red", "This IA cannot run a red check.");
  const run = await probe.redCheck(
    request.workspace,
    implementation,
    request.test_command,
    request.timeout_ms,
    signal,
  );
  if (!run.ok) return run;
  if (signal?.aborted === true)
    return err(new AnalysisCancelledError(OPERATION, { cause: signal.reason }));
  const exit = completedTestExit(run.value);
  if (!exit.ok)
    return refuse("require_red", `Red check incomplete. ${exit.error}`);
  return exit.value === 0
    ? violation(
        "tests_not_red",
        request.node_id,
        "The tests pass with this node's files replaced by empty stubs, so they do not test them. Make the tests import and exercise the implementation.",
      )
    : ok(null);
};

const MAX_LISTED_SURVIVORS = 5;

const weakTests = (
  nodeId: string,
  run: InventionMutationRun,
  minScore: number,
): Result<never, InventionViolation> => {
  const listed = run.survivors.slice(0, MAX_LISTED_SURVIVORS).map((entry) => {
    const at =
      entry.column === undefined
        ? `${entry.file}:${entry.line}`
        : `${entry.file}:${entry.line}:${entry.column}`;
    const edit =
      entry.original === undefined || entry.replacement === undefined
        ? entry.operator
        : `${entry.original}->${entry.replacement}`;
    return `${at} ${edit}`;
  });
  const score = (run.killed / run.mutants).toFixed(2);
  return violation(
    "tests_weak",
    nodeId,
    `Tests caught ${run.killed} of ${run.mutants} mutants (score ${score}, below ${minScore.toFixed(2)}). Surviving mutants: ${listed.join(", ")}`,
  );
};

/** With require_mutation, the tests must kill enough small mutations of the implementation. */
export const requireMutation = async (
  probe: InventionBuildProbe,
  request: ResolvedBuildRequest,
  files: readonly InventionBuildFile[],
  signal?: AbortSignal,
): Promise<
  Result<
    { mutants: number; killed: number; ignored?: number } | undefined,
    AnalysisError | InventionViolation
  >
> => {
  const { require_mutation: required } = request;
  if (required === undefined) return ok(undefined);
  if (probe.mutationCheck === undefined)
    return refuse("require_mutation", "This IA cannot run a mutation check.");
  const implementation = checkSourcePaths(files, request.test_files);
  if (implementation.length === 0)
    return refuse(
      "require_mutation",
      "require_mutation needs implementation files to mutate; this build submits none.",
    );
  const run = await probe.mutationCheck(
    request.workspace,
    implementation,
    request.test_command,
    {
      timeoutMs: request.timeout_ms,
      maxMutants: required.max_mutants,
      ...(signal !== undefined && { signal }),
    },
  );
  if (!run.ok) return run;
  const ignore = required.ignore ?? [];
  const { mutants, killed, ignored } = scoreWithIgnored(run.value, ignore);
  const survivors = run.value.survivors.filter((s) => !isIgnored(s, ignore));
  if (mutants > 0 && killed / mutants < required.min_score)
    return weakTests(
      request.node_id,
      { mutants, killed, survivors },
      required.min_score,
    );
  return ok({ mutants, killed, ...(ignored > 0 && { ignored }) });
};

/** Digest the implementation's public interface; undefined when the probe cannot. */
export const digestInterface = async (
  probe: InventionBuildProbe,
  workspace: string,
  implementation: readonly InventionBuildFile[],
): Promise<Result<string | undefined, AnalysisError>> =>
  probe.interfaceDigest === undefined
    ? ok(undefined)
    : probe.interfaceDigest(
        workspace,
        implementation.map((file) => file.path),
        OPERATION,
      );

/** Run the checks in a temporary copy of the workspace when the request asks to isolate; always dispose it. */
export const inCheckRoot = async <T>(
  probe: InventionBuildProbe,
  request: ResolvedBuildRequest,
  run: (root: string) => Promise<Result<T, AnalysisError | InventionViolation>>,
): Promise<Result<T, AnalysisError | InventionViolation>> => {
  if (request.isolate !== true) return run(request.workspace);
  if (probe.sandbox === undefined)
    return refuse("isolate", "This IA cannot isolate checks in a sandbox.");
  const sandbox = await probe.sandbox(request.workspace, OPERATION);
  if (!sandbox.ok) return sandbox;
  try {
    return await run(sandbox.value.root);
  } finally {
    await sandbox.value.dispose();
  }
};
