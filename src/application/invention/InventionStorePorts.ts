import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type { InventionCatalogEntry } from "../../domain/invention/inventionCatalog.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type {
  InventionCostHistory,
  InventionCostHistoryRead,
} from "../../domain/invention/inventionCostHistory.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import type { InventionTestRunner } from "../../domain/invention/inventionTestDiscovery.js";
import type { Result } from "../../domain/result.js";
import type { InventionAgentStore } from "./InventionAgentRun.js";
import type { InventionDefectPorts } from "./InventionDefects.js";
import type { InventionRunFaultStore } from "./InventionRunFaults.js";
import type { RunJournalStore } from "./InventionRunJournal.js";
import type { InventionBudget } from "../../domain/invention/inventionBudget.js";
import type { PlanPanel } from "../../domain/invention/inventionPlanPanel.js";
import type { ReviewerConfig } from "../../domain/invention/inventionReviewConfig.js";
import type { TestLimitsConfig } from "../../domain/invention/inventionTimeLimits.js";

/** The workspace's IA configuration in `.ia/config.json`. */
export interface InventionWorkspaceConfig {
  readonly reviewer?: ReviewerConfig;
  readonly test_limits?: TestLimitsConfig;
  readonly test_runner?: InventionTestRunner;
  /** The command that builds a leaf from its brief, and how many run at once. */
  readonly builder?: {
    readonly command?: readonly string[];
    readonly preset?: "claude";
    readonly model?: string;
    /** Model for the first attempt of a leaf at most `small_loc` lines (preset only). */
    readonly small_model?: string;
    readonly small_loc?: number;
    /** Dollar cap for one builder run (preset only). */
    readonly max_run_usd?: number;
    readonly concurrency: number;
    readonly timeout_ms: number;
    readonly attempts: number;
  };
  /** The command that plans the tree: knowledge and decisions per node. */
  readonly planner?: {
    readonly panel?: PlanPanel;
    readonly command?: readonly string[];
    readonly preset?: "claude";
    readonly model?: string;
    /** Model for the first attempts on a node at `small_depth` or deeper (preset only). */
    readonly small_model?: string;
    readonly small_depth?: number;
    /** Dollar cap for one planner run (preset only). */
    readonly max_run_usd?: number;
    readonly concurrency?: number;
    readonly timeout_ms: number;
    readonly attempts: number;
  };
  /** The registries searched for prior art. */
  readonly registries?: readonly ("npm" | "pypi" | "crates" | "github")[];
}

/** Port that reads and writes the invention ledger of one workspace; members are plain functions, safe to detach. */
export interface InventionLedgerStore
  extends
    InventionAgentStore,
    InventionDefectPorts,
    InventionRunFaultStore,
    RunJournalStore {
  readonly missingTools?: (workspace: string) => Promise<string[]>;
  readonly readBudget?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<InventionBudget | null, AnalysisError>>;
  readonly read: (
    workspace: string,
    operation: string,
  ) => Promise<Result<InventionLedger | null, AnalysisError>>;
  readonly write: (
    workspace: string,
    ledger: InventionLedger,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Hold the workspace's cross-process lock while the task runs. */
  readonly lock?: <T>(
    workspace: string,
    operation: string,
    task: () => Promise<Result<T, AnalysisError>>,
  ) => Promise<Result<T, AnalysisError>>;
  /** Append one event to the workspace's event log. */
  readonly appendEvent?: (
    workspace: string,
    event: InventionEvent,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read the workspace's event log in order. */
  readonly readEvents?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<readonly InventionEvent[], AnalysisError>>;
  /** Read the workspace's IA configuration, such as its test runner; a missing file is empty. */
  /** Append one survey row to `.ia/survey.jsonl`. */
  readonly appendSurveyRow?: (
    workspace: string,
    row: InventionSurveyRow,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read the survey journal; unreadable lines are skipped. */
  readonly readSurveyRows?: (
    workspace: string,
    operation: string,
  ) => Promise<
    Result<{ readonly rows: readonly InventionSurveyRow[] }, AnalysisError>
  >;
  /** Write one dispatch attempt's builder output to `.ia/builds/<node>/attempt-<n>.log`; returns the path. */
  readonly writeBuildLog?: (
    workspace: string,
    log: {
      readonly nodeId: string;
      readonly attempt: number;
      readonly text: string;
    },
    operation: string,
  ) => Promise<Result<string, AnalysisError>>;
  /** Write a builder brief to `.ia/briefs/<node>.md`; returns the file's absolute path. */
  readonly writeBrief?: (
    workspace: string,
    nodeId: string,
    text: string,
    operation: string,
  ) => Promise<Result<string, AnalysisError>>;
  /** Read and remove `.ia/briefs/plan-<node>.answer.json`, the planner's long answer; null when absent. */
  readonly takePlanAnswer?: (
    workspace: string,
    nodeId: string,
    operation: string,
  ) => Promise<Result<string | null, AnalysisError>>;
  /** Read and remove `.ia/briefs/<brief>.cost.json`, the spend of the claude run on that brief; null when absent. */
  readonly takeRunCost?: (
    workspace: string,
    briefId: string,
    operation: string,
  ) => Promise<Result<InventionSpend | null, AnalysisError>>;
  readonly readConfig?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<InventionWorkspaceConfig, AnalysisError>>;
  /** Write the workspace's IA configuration atomically. */
  readonly writeConfig?: (
    workspace: string,
    config: InventionWorkspaceConfig,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read `.ia/costs.json`, the remembered cost of planner and builder runs; unusable or missing is empty history. */
  readonly readCostHistory?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<InventionCostHistoryRead, AnalysisError>>;
  /** Write `.ia/costs.json` atomically. */
  readonly writeCostHistory?: (
    workspace: string,
    history: InventionCostHistory,
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read the workspace's live and expired build claims. */
  readonly readClaims?: (
    workspace: string,
    operation: string,
  ) => Promise<Result<readonly InventionClaim[], AnalysisError>>;
  /** Replace the workspace's build claims. */
  readonly writeClaims?: (
    workspace: string,
    claims: readonly InventionClaim[],
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Append entries to a caller-named catalog shared across inventions. */
  readonly appendCatalog?: (
    catalog: string,
    entries: readonly InventionCatalogEntry[],
    operation: string,
  ) => Promise<Result<null, AnalysisError>>;
  /** Read every entry of a caller-named catalog. */
  readonly readCatalog?: (
    catalog: string,
    operation: string,
  ) => Promise<Result<readonly InventionCatalogEntry[], AnalysisError>>;
}
