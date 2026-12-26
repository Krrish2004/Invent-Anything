import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { failureLines } from "../../domain/invention/inventionFailureLines.js";
import { isFlakyRefusal } from "../../domain/invention/inventionFlake.js";
import type {
  InventionBuildFile,
  InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import type { z } from "zod";
import type { reverifyInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import type { Result } from "../../domain/result.js";
import { compositeKey } from "../../domain/unicodeCodePointOrder.js";
import { bootInputSelection, plainTestPath } from "./InventionBootInputs.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

type ReverifyInventionInput = z.output<typeof reverifyInventionInputSchema>;

const paths = (files: readonly InventionBuildFile[]): string[] =>
  files.map((file) => file.path);

/** The reverify request fields a resubmission needs. */
export type Shape = Pick<
  ReverifyInventionInput,
  "workspace" | "require_red" | "timeout_ms" | "concurrency"
>;

/** The resubmission of a node: its recorded build, a re-pin for an existing leaf, or its planned files. */
export const submissionFor = (
  ledger: InventionLedger,
  nodeId: string,
  request: Shape,
): SubmitInventionBuildInput => {
  const node = ledger.nodes[nodeId];
  const isolate = request.concurrency > 1 && request.require_red;
  const common = {
    workspace: request.workspace,
    node_id: nodeId,
    require_red: request.require_red,
    timeout_ms: request.timeout_ms,
    ...(isolate && { isolate: true }),
  };
  if (node?.build?.pin !== undefined) {
    return {
      ...common,
      files: [],
      test_files: [],
      edited_files: [],
    } as SubmitInventionBuildInput;
  }
  if (node?.build != null) {
    const edited = node.build.files.filter((file) => file.measure === "diff");
    const whole = node.build.files.filter((file) => file.measure !== "diff");
    return {
      ...common,
      files: paths(whole),
      test_files: paths(node.build.test_files),
      edited_files: paths(edited),
      test_command: node.build.test_command,
    } as SubmitInventionBuildInput;
  }
  const planned =
    node?.decision?.kind === "buildable" ? (node.decision.files ?? []) : [];
  return {
    ...common,
    files: [...planned],
    test_files: [],
    edited_files: [],
  } as SubmitInventionBuildInput;
};

/** Replay optional inputs still present, while retaining paths the plan or command requires. */
export const withPresentBootInputs = async (
  probe: Pick<InventionBuildProbe, "listBootInputs">,
  submission: SubmitInventionBuildInput,
  planned: readonly string[] = [],
): Promise<SubmitInventionBuildInput> => {
  const { test_command: command, test_files: tests, workspace } = submission;
  const boot = bootInputSelection(command);
  if (!tests.some(boot.uses)) return submission;
  const listed = await probe.listBootInputs?.(workspace, "reverify_invention");
  if (listed?.ok !== true) return submission;
  const retained = new Set([
    ...listed.value,
    ...planned.map(plainTestPath),
    ...(command ?? []),
  ]);
  return {
    ...submission,
    test_files: tests.filter((path) => !boot.uses(path) || retained.has(path)),
  };
};

/** How every reason line of a node's rebuild starts; `rebuildReasonOf` finds the line by it. */
const reasonStart = (nodeId: string): string => `Node ${nodeId}'s rebuild `;

/** A flaky run leaves the previous build intact and only contributes a limitation. */
export const countsAsRebuilt = (
  result: Awaited<ReturnType<typeof submitBuildInWorkspace>>,
): boolean => result.ok || !isFlakyRefusal(result.error);

/**
 * Why a rebuild did not pass: a refusal with its message, or a run whose tests failed, followed by
 * the lines of its output that name the failing tests (nothing more when the run printed nothing).
 */
export const failureReason = (
  nodeId: string,
  result: Awaited<ReturnType<typeof submitBuildInWorkspace>>,
): string => {
  if (!result.ok)
    return `${reasonStart(nodeId)}was refused: ${result.error.userMessage ?? result.error.message}`;
  const failing = failureLines(result.value.build?.output_tail ?? "");
  return failing === ""
    ? `${reasonStart(nodeId)}ran and its tests failed.`
    : `${reasonStart(nodeId)}ran and its tests failed: ${failing}`;
};

/** The reason `failureReason` gave for the node, found among a reverify result's limitations. */
export const rebuildReasonOf = (
  nodeId: string,
  limitations: readonly string[],
): string | undefined =>
  limitations.find((line) => line.startsWith(reasonStart(nodeId)));

type Scan<T> = Promise<Result<T, AnalysisError>>;

/**
 * The context with the test listing and import scans memoized for one reverify call: every
 * member and submission of a round would otherwise re-list and re-scan every test file.
 */
export const memoizedScans = (
  context: InventionServiceContext,
): InventionServiceContext => {
  const { listTests, imports } = context.probe;
  const lists = new Map<string, Scan<readonly string[]>>();
  const scans = new Map<string, Scan<ReadonlyMap<string, readonly string[]>>>();
  const probe: InventionBuildProbe = {
    ...context.probe,
    ...(listTests && {
      listTests: (workspace: string, operation: string) => {
        const hit = lists.get(workspace) ?? listTests(workspace, operation);
        lists.set(workspace, hit);
        return hit;
      },
    }),
    ...(imports && {
      imports: (
        workspace: string,
        files: readonly string[],
        operation: string,
        options?: { readonly valueOnly?: boolean },
      ) => {
        // A value-only scan (no type-only imports) is a different answer from a full one.
        const valueOnly = options?.valueOnly === true;
        const key = compositeKey([String(valueOnly), workspace, ...files]);
        const hit =
          scans.get(key) ??
          imports(workspace, files, operation, valueOnly ? { valueOnly } : {});
        scans.set(key, hit);
        return hit;
      },
    }),
  };
  return { ...context, probe };
};
