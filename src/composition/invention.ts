import { missingTools } from "../invention/ToolRequirements.js";
import { scaffoldInventionRunner } from "../invention/InventionRunnerScaffold.js";
import type { InventionProgressEvent } from "../domain/invention/inventionProgressEvents.js";
import { InventionService } from "../application/invention/InventionService.js";
import type { InventionLedgerStore } from "../application/invention/InventionService.js";
import type { InventionBuildProbe } from "../application/invention/InventionBuildWorkflow.js";
import { measureInventionFiles } from "../invention/InventionBuildFiles.js";
import {
  appendInventionCatalog,
  readInventionCatalog,
} from "../invention/InventionCatalogFile.js";
import {
  readInventionClaims,
  writeInventionClaims,
} from "../invention/InventionClaimsFile.js";
import {
  appendInventionEvent,
  readInventionEvents,
} from "../invention/InventionEventLog.js";
import {
  gitBaseCommit,
  measureEditedFiles,
} from "../invention/InventionGitDiff.js";
import { scanInventionImports } from "../invention/InventionImportScan.js";
import { digestInventionInterface } from "../invention/InventionInterfaceDigest.js";
import {
  readInventionConfig,
  writeInventionConfig,
} from "../invention/InventionConfigFile.js";
import {
  readInventionCostHistory,
  writeInventionCostHistory,
} from "../invention/InventionCostHistory.js";
import { InventionLedgerFile } from "../invention/InventionLedgerFile.js";
import { withLedgerLock } from "../invention/InventionLedgerLock.js";
import { confirmMutant } from "../invention/InventionMutantConfirm.js";
import { runMutationCheck } from "../invention/InventionMutationCheck.js";
import { createInventionSandbox } from "../invention/InventionSandbox.js";
import { describeInventionSource } from "../invention/InventionSourceDescribe.js";
import {
  restoreInterruptedRedCheck,
  runRedCheck,
} from "../invention/InventionRedCheck.js";
import { scanSourceTree } from "../invention/InventionSourceScan.js";
import { runInventionTest } from "../invention/InventionTestCommand.js";
import { listInventionTests } from "../invention/InventionTestListing.js";
import { listInventionBootInputs } from "../invention/InventionBootInputListing.js";
import {
  listWorkspaceFiles,
  removeWorkspaceFiles,
} from "../invention/InventionWorkspaceFiles.js";
import { readRunnerFacts } from "../invention/InventionRunnerFacts.js";
import { changedSinceRef } from "../invention/InventionChangedFiles.js";
import {
  takeInventionPlanAnswer,
  takeInventionRunCost,
  writeInventionBrief,
} from "../invention/InventionBriefFile.js";
import { pinExistingSource } from "../invention/InventionPins.js";
import { writeInventionBuildLog } from "../invention/InventionBuildLog.js";
import {
  presetBuilderCommand,
  presetDiffCommand,
  presetPlannerCommand,
} from "../invention/InventionBuilderPreset.js";
import {
  appendSurveyRow,
  readSurveyRows,
} from "../invention/InventionSurveyJournal.js";
import { findPriorArt } from "../invention/InventionPriorArt.js";
import { scanPackageImports } from "../invention/InventionPackageImports.js";
import { runInventionReport } from "../invention/InventionReportRun.js";
import { buildSkewPort } from "../application/invention/InventionBuildSkew.js";
import { gateProcessStarts } from "../application/invention/InventionProcessGate.js";
import { resourceGate } from "../application/invention/InventionResourceGate.js";
import { withNestedPins } from "../application/invention/InventionNestedPin.js";
import { resourceGuardSettings } from "../domain/invention/inventionResourceGuard.js";
import { readBuildStamp } from "../invention/InventionBuildStampProbe.js";
import { readInventionBudget } from "../invention/InventionBudgetFile.js";
import {
  appendDefectRows,
  readDefectRows,
} from "../invention/InventionDefectStore.js";
import {
  writeInventionAgentBrief,
  takeInventionAgentAnswer,
  takeInventionAgentCost,
} from "../invention/InventionAgentBriefFile.js";
import {
  readInventionActiveRuns,
  clearInventionActiveRun,
  endRunProcesses,
  inventionStopRequested,
} from "../invention/InventionActiveRunFile.js";
import {
  currentProcessOwner,
  isOwnerAlive,
} from "../invention/InventionProcessOwner.js";
import { takeInventionRunFault } from "../invention/InventionRunFaultFile.js";
import {
  appendRunRows,
  readRunRows,
} from "../invention/InventionRunJournalStore.js";
import { presetReviewerCommand } from "../invention/InventionReviewerPreset.js";
import { snapshotInventionFiles } from "../invention/InventionFileSnapshot.js";
import { materializeInventionImports } from "../invention/InventionImportFiles.js";
import { resolveNestedWorkspace } from "../invention/InventionNestedWorkspace.js";
import { readInventionReference } from "../invention/InventionReferenceFile.js";
import { probeLoad } from "../invention/InventionLoadProbe.js";
import { readInventionSideFile } from "../invention/InventionSideFile.js";
import { probeMemory } from "../invention/InventionMemoryProbe.js";
import { writeBootHarnessFile } from "../invention/InventionBootHarnessFile.js";

type Environment = Readonly<Record<string, string | undefined>>;

/** The workspace ledger file, its lock, event log and claims, plus shared catalogs; every read first restores an interrupted check. */
const createInventionStore = (
  file: InventionLedgerFile,
): InventionLedgerStore => {
  return {
    missingTools,
    read: async (workspace, operation) => {
      const restored = await restoreInterruptedRedCheck(workspace);
      return restored.ok ? file.read(workspace, operation) : restored;
    },
    write: (workspace, ledger, operation) =>
      file.write(workspace, ledger, operation),
    lock: async (workspace, operation, task) => {
      const held = await withLedgerLock(workspace, operation, task);
      return held.ok ? held.value : held;
    },
    appendEvent: appendInventionEvent,
    readEvents: readInventionEvents,
    readClaims: readInventionClaims,
    writeClaims: writeInventionClaims,
    appendCatalog: appendInventionCatalog,
    readCatalog: readInventionCatalog,
    readConfig: readInventionConfig,
    writeConfig: writeInventionConfig,
    readCostHistory: readInventionCostHistory,
    writeCostHistory: writeInventionCostHistory,
    writeBrief: writeInventionBrief,
    takePlanAnswer: takeInventionPlanAnswer,
    takeRunCost: takeInventionRunCost,
    writeBuildLog: writeInventionBuildLog,
    appendSurveyRow,
    readSurveyRows,
    appendRunRows,
    readRunRows,
    readBudget: readInventionBudget,
    appendDefects: appendDefectRows,
    readDefects: readDefectRows,
    writeAgentBrief: writeInventionAgentBrief,
    takeAgentAnswer: takeInventionAgentAnswer,
    takeAgentCost: takeInventionAgentCost,
    takeRunFault: takeInventionRunFault,
  };
};

/** Real measurement, tests, scans, red and mutation checks, git diffs, interface digests and REA analysis. */
const createInventionProbe = (
  environment: Environment,
  file: InventionLedgerFile,
): InventionBuildProbe => ({
  buildSkew: buildSkewPort(readBuildStamp(), readBuildStamp, new Date()),
  resourceGate: (requested, label) =>
    resourceGate(probeMemory, environment, requested, label),
  reviewerPreset: presetReviewerCommand,
  snapshotFiles: snapshotInventionFiles,
  readReference: readInventionReference,
  materializeImports: materializeInventionImports,
  readLinkedLedger: (workspace, operation) => file.read(workspace, operation),
  nestedWorkspace: resolveNestedWorkspace,
  readActiveRuns: readInventionActiveRuns,
  clearActiveRun: clearInventionActiveRun,
  ownerAlive: isOwnerAlive,
  endRunProcesses,
  processOwner: currentProcessOwner,
  stopRequested: inventionStopRequested,
  loadAverage: probeLoad,
  readSideFile: readInventionSideFile,
  writeBootHarness: writeBootHarnessFile,
  measure: measureInventionFiles,
  runTest: runInventionTest,
  runReport: runInventionReport,
  pinOf: pinExistingSource,
  builderPreset: presetBuilderCommand,
  plannerPreset: presetPlannerCommand,
  diffCommand: presetDiffCommand,
  priorArt: (workspace, query, operation) =>
    findPriorArt(workspace, query, operation),
  packageImports: scanPackageImports,
  imports: scanInventionImports,
  redCheck: runRedCheck,
  measureEdits: measureEditedFiles,
  baseCommit: gitBaseCommit,
  scanSources: scanSourceTree,
  mutationCheck: runMutationCheck,
  confirmMutant,
  interfaceDigest: digestInventionInterface,
  describeSource: describeInventionSource,
  sandbox: createInventionSandbox,
  listTests: listInventionTests,
  listBootInputs: listInventionBootInputs,
  listFiles: listWorkspaceFiles,
  removeFiles: removeWorkspaceFiles,
  runnerFacts: readRunnerFacts,
  scaffoldRunner: scaffoldInventionRunner,
  changedSince: changedSinceRef,
  // REA's analysis stack loads only when a gather actually runs.
  analyzeTarget: async (target, signal, operations) =>
    (await import("./inventionEvidence.js")).analyzeInventionTarget(
      environment,
      target,
      signal,
      operations,
    ),
  writeEvidenceBundle: async (path, records, operation) =>
    (await import("./inventionEvidence.js")).writeInventionEvidenceBundle(
      path,
      records,
      operation,
    ),
});

/** Compose the invention service over the workspace store and the real build probe. */
export const createInventionService = (
  environment: Environment = process.env,
  options: {
    readonly progress?: (event: InventionProgressEvent) => void;
  } = {},
): InventionService => {
  const file = new InventionLedgerFile();
  const probe = withNestedPins(createInventionProbe(environment, file));
  return new InventionService(
    createInventionStore(file),
    gateProcessStarts(probe, {
      memory: probeMemory,
      settings: resourceGuardSettings(environment),
    }),
    options.progress,
  );
};
