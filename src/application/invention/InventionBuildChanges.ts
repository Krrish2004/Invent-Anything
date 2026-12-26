import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { Evidence } from "../../domain/evidence.js";
import type {
  InventionBuildFile,
  InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import {
  isUnintegratedSplit,
  passingBuildId,
} from "../../domain/invention/inventionStatus.js";
import type { Result } from "../../domain/result.js";
import type { InventionBatchPorts } from "./InventionBatchPorts.js";
import { existingSourceOfNode, pinChanged } from "./InventionExistingBuild.js";
import type { InventionBuilderPresetPorts } from "./InventionBuilderPresetPorts.js";
import type { InventionExistingPorts } from "./InventionExistingPorts.js";
import type { InventionActiveRunPorts } from "./InventionActiveRuns.js";
import type { InventionAgentProbe } from "./InventionAgentRun.js";
import type { InventionBuildSkewPorts } from "./InventionBuildSkew.js";
import type { InventionHardenProbe } from "./InventionHardenLeaf.js";
import type { InventionLinkedLedgerPorts } from "./InventionLinkedLedgerPorts.js";
import type { InventionImportPorts } from "./InventionNestedImports.js";
import type { InventionReferencePorts } from "./InventionReferencePorts.js";
import type { InventionFlakePorts } from "./InventionRepeatRuns.js";
import type { InventionResourcePorts } from "./InventionResourceGate.js";
import { mountDrifted } from "./InventionBuildMount.js";
import { bootInputSelection } from "./InventionBootInputs.js";
import type { InventionVerificationPorts } from "./InventionVerificationPorts.js";

const MEASURE_OPERATION = "submit_invention_build";

/** The port to the workspace filesystem and the test runner; members are plain functions, safe to detach. */
export interface InventionBuildProbe
  extends
    InventionActiveRunPorts,
    InventionAgentProbe,
    InventionBuildSkewPorts,
    InventionHardenProbe,
    InventionLinkedLedgerPorts,
    InventionImportPorts,
    InventionReferencePorts,
    InventionFlakePorts,
    InventionResourcePorts,
    InventionVerificationPorts,
    InventionExistingPorts,
    InventionBatchPorts,
    InventionBuilderPresetPorts {
  readonly measure: (
    workspace: string,
    paths: readonly string[],
    operation: string,
  ) => Promise<Result<readonly InventionBuildFile[], AnalysisError>>;
  /** `valueOnly` leaves type-only imports out (for grouping files into units). */
  readonly imports?: (
    workspace: string,
    paths: readonly string[],
    operation: string,
    options?: { readonly valueOnly?: boolean },
  ) => Promise<Result<ReadonlyMap<string, readonly string[]>, AnalysisError>>;
  readonly measureEdits?: (
    workspace: string,
    paths: readonly string[],
    baseCommit: string,
    operation: string,
  ) => Promise<Result<readonly InventionBuildFile[], AnalysisError>>;
  readonly baseCommit?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<string | null, AnalysisError>>;
  readonly scanSources?: (
    root: string,
    operation: string,
  ) => Promise<Result<readonly { path: string; loc: number }[], AnalysisError>>;
  /** Digest the public interface of the files. */
  readonly interfaceDigest?: (
    workspace: string,
    files: readonly string[],
    operation: string,
  ) => Promise<Result<string, AnalysisError>>;
  /** Run REA's artifact inspection on a target and return its Evidence. */
  readonly analyzeTarget?: (
    target: string,
    signal?: AbortSignal,
    operations?: readonly string[],
  ) => Promise<
    Result<
      {
        readonly records: readonly Evidence[];
        readonly failures: readonly {
          readonly operation: string;
          readonly reason: string;
        }[];
      },
      AnalysisError
    >
  >;
  /** Read source files for drafting knowledge: doc comments, exports, internal imports. */
  readonly describeSource?: (
    workspace: string,
    paths: readonly string[],
    operation: string,
  ) => Promise<Result<readonly InventionSourceDescription[], AnalysisError>>;
  /** Facts for test runner detection: package.json and which marker files exist. */
  readonly runnerFacts?: (
    workspace: string,
    operation: string,
  ) => Promise<
    Result<
      { readonly packageJson?: unknown; readonly files: readonly string[] },
      AnalysisError
    >
  >;
  /** Write the smallest project the matching runner detection finds; never overwrites a file. */
  readonly scaffoldRunner?: (
    workspace: string,
    runner: "node" | "python" | "c" | "kernel" | "kernel64",
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  readonly writeBootHarness?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Files changed since a git ref, plus uncommitted and untracked files. */
  readonly changedSince?: (
    workspace: string,
    ref: string,
    operation: string,
  ) => Promise<Result<readonly string[], AnalysisError>>;
  /** List every test file in the workspace. */
  readonly listTests?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<readonly string[], AnalysisError>>;
  /** Optional boot inputs visible to the live Makefile, regardless of Git status. */
  readonly listBootInputs?: InventionBuildProbe["listTests"];
  /** List the workspace's files: tracked plus untracked, ignored files and `.ia/` left out. */
  readonly listFiles?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<readonly string[], AnalysisError>>;
  /** Remove workspace files; refuses any path outside the workspace or under `.ia/`. Returns the paths removed. */
  readonly removeFiles?: (
    workspace: string,
    paths: readonly string[],
    operation: string,
  ) => Promise<Result<readonly string[], AnalysisError>>;
  /** Seal Evidence records into an REA evidence bundle at the path. */
  readonly writeEvidenceBundle?: (
    path: string,
    records: readonly Evidence[],
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
}

export type {
  InventionMutationRun,
  InventionSandbox,
  InventionSourceDescription,
} from "./InventionProbeResults.js";
import type { InventionSourceDescription } from "./InventionProbeResults.js";

const matchesRecorded = (
  recorded: readonly InventionBuildFile[],
  measured: readonly InventionBuildFile[],
): boolean => {
  if (measured.length < recorded.length) return false;
  const digests = new Map(measured.map((file) => [file.path, file.sha256]));
  return recorded.every((file) => digests.get(file.path) === file.sha256);
};

const hasChanged = async (
  probe: InventionBuildProbe,
  workspace: string,
  files: readonly InventionBuildFile[],
): Promise<boolean> => {
  // A planned file can also be a test file; measure each path once.
  const recorded = [
    ...new Map(files.map((file) => [file.path, file])).values(),
  ];
  const paths = recorded.map((file) => file.path);
  const measured = await probe.measure(workspace, paths, MEASURE_OPERATION);
  return !measured.ok || !matchesRecorded(recorded, measured.value);
};

/** Of the given nodes, those with a passing build whose recorded files no longer measure the same. */
export const changedBuildNodes = async (
  probe: InventionBuildProbe,
  workspace: string,
  ledger: InventionLedger,
  nodeIds: readonly string[],
): Promise<string[]> => {
  const changed: string[] = [];
  let bootInputs: Promise<Result<readonly string[], AnalysisError>> | undefined;
  for (const id of nodeIds) {
    const node = Object.hasOwn(ledger.nodes, id) ? ledger.nodes[id] : undefined;
    if (node?.build == null || passingBuildId(node) === null) continue;
    // A split without integration tests completes with its children; an old build it keeps is irrelevant.
    if (isUnintegratedSplit(node)) continue;
    if (await mountDrifted(probe, node)) {
      changed.push(id);
      continue;
    }
    if (
      node.build.pin !== undefined ||
      existingSourceOfNode(node) !== undefined
    ) {
      if (await pinChanged(probe, workspace, node)) changed.push(id);
      continue;
    }
    const recorded = [...node.build.files, ...node.build.test_files];
    const tests = node.build.test_files.map(({ path }) => path);
    const boot = bootInputSelection(node.build.test_command);
    if (boot.hasTests && probe.listBootInputs !== undefined) {
      bootInputs ??= probe.listBootInputs(workspace, MEASURE_OPERATION);
      const listed = await bootInputs;
      const known = new Set(tests);
      if (
        !listed.ok ||
        boot.required.some((path) => !known.has(path)) ||
        listed.value.some((path) => boot.uses(path) && !known.has(path))
      ) {
        changed.push(id);
        continue;
      }
    }
    if (await hasChanged(probe, workspace, recorded)) changed.push(id);
  }
  return changed;
};
