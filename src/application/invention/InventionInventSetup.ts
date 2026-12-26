import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import {
  inventInputSchema,
  type InventInput,
} from "../../domain/invention/inventionInventRequests.js";
import {
  configureInventionInputSchema,
  reverifyInventionInputSchema,
} from "../../domain/invention/inventionMaintenanceRequests.js";
import {
  DEFAULT_BUILDER_MODEL,
  DEFAULT_PLANNER_MODEL,
} from "../../domain/invention/inventionModels.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { plannerConfigSchema } from "../../domain/invention/inventionPlanRequests.js";
import { DEVICES_MARKER } from "../../domain/invention/inventionRunnerInference.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok, type Result } from "../../domain/result.js";
import { changedBuildNodes } from "./InventionBuildChanges.js";
import { configureInWorkspace } from "./InventionConfigureWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  loadInventionLedger,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const OPERATION = "invent";

/** The `--runner` choices, read from the request schema so the message cannot fall behind it. */
const RUNNERS = inventInputSchema.shape.runner.unwrap().options.join("|");

const noRunner = (workspace: string) =>
  new AnalysisInputError(OPERATION, {
    userMessage:
      `No test runner is configured or detected in ${workspace}. ` +
      `Pass --runner ${RUNNERS} to write a minimal project, or run configure-invention to set a test runner.`,
  });

/** Write the minimal project for request.runner; true when a runner was requested and the port ran. */
const scaffoldFor = async (
  context: InventionServiceContext,
  request: InventInput,
): Promise<Result<boolean, AnalysisError>> => {
  const { scaffoldRunner } = context.probe;
  if (request.runner === undefined || scaffoldRunner === undefined)
    return ok(false);
  const written = await scaffoldRunner(
    request.workspace,
    request.runner,
    OPERATION,
  );
  return written.ok ? ok(true) : written;
};

/**
 * The claude planner preset for a config without a planner. The default model is written out, so
 * the workspace keeps the model it started with when the default changes later.
 */
const defaultPlanner = (config?: InventionWorkspaceConfig) =>
  config?.planner === undefined
    ? plannerConfigSchema.parse({
        preset: "claude",
        model: DEFAULT_PLANNER_MODEL,
      })
    : undefined;

/** The claude builder preset for a config without a builder, with its default model written out. */
const defaultBuilder = (config?: InventionWorkspaceConfig) =>
  config?.builder === undefined
    ? configureInventionInputSchema.shape.builder.parse({
        preset: "claude",
        model: DEFAULT_BUILDER_MODEL,
      })
    : undefined;

/** Change the main model of a saved Claude preset, or select that preset for a custom command. */
const modelOverride = <
  Config extends {
    readonly preset?: "claude";
    readonly command?: readonly string[];
  },
>(
  saved: Config | undefined,
  model: string | undefined,
) => {
  if (model === undefined) return undefined;
  const compatible = saved?.preset === "claude" && saved.command === undefined;
  return { ...(compatible && saved), preset: "claude" as const, model };
};

/** Refresh machine-local paths only in existing workspaces whose Makefile uses the boot harness. */
const refreshBootHarness = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<Result<null, AnalysisError>> => {
  const { runnerFacts, writeBootHarness } = context.probe;
  if (runnerFacts === undefined || writeBootHarness === undefined)
    return ok(null);
  const facts = await runnerFacts(workspace, OPERATION);
  return facts.ok && facts.value.files.includes(DEVICES_MARKER)
    ? writeBootHarness(workspace, OPERATION)
    : ok(null);
};

const detectOrScaffold = async (
  context: InventionServiceContext,
  request: InventInput,
  detectInput: ReturnType<typeof configureInventionInputSchema.parse>,
): Promise<Result<null, AnalysisError>> => {
  const detected = await configureInWorkspace(context, detectInput);
  if (!detected.ok) return detected;
  if (detected.value.config.test_runner !== undefined)
    return refreshBootHarness(context, request.workspace);
  const scaffolded = await scaffoldFor(context, request);
  if (!scaffolded.ok) return scaffolded;
  if (!scaffolded.value) return err(noRunner(request.workspace));
  const again = await configureInWorkspace(context, detectInput);
  if (!again.ok) return again;
  return again.value.config.test_runner === undefined
    ? err(noRunner(request.workspace))
    : ok(null);
};

/**
 * Write the planner and builder into the workspace config, and a detected test runner when it has none.
 * A full planner or builder request wins. A model override preserves the saved Claude preset's
 * other settings. Otherwise keep the saved config or select the default Claude preset with
 * its default model (Opus plans, Sonnet builds). With no runner configured or detected, `runner`
 * writes the minimal project; without it the call refuses.
 */
export const configureForInvent = async (
  context: InventionServiceContext,
  request: InventInput,
): Promise<Result<null, AnalysisError>> => {
  const { workspace } = request;
  const existing = await context.store.readConfig?.(workspace, OPERATION);
  if (existing !== undefined && !existing.ok) return existing;
  const config = existing?.value;
  const planner =
    request.planner ??
    modelOverride(config?.planner, request.planner_model) ??
    defaultPlanner(config);
  const builder =
    request.builder ??
    modelOverride(config?.builder, request.builder_model) ??
    defaultBuilder(config);
  const given = {
    workspace,
    apply: true,
    ...(planner !== undefined && { planner }),
    ...(builder !== undefined && { builder }),
  };
  const detect = config?.test_runner === undefined;
  if (!detect && planner === undefined && builder === undefined)
    return refreshBootHarness(context, workspace);
  const input = configureInventionInputSchema.parse({ ...given, detect });
  if (detect) return detectOrScaffold(context, request, input);
  const plain = await configureInWorkspace(context, input);
  return plain.ok ? refreshBootHarness(context, workspace) : plain;
};

const completeNodes = async (
  context: InventionServiceContext,
  workspace: string,
): Promise<Result<ReadonlySet<string>, AnalysisError>> => {
  const loaded = await loadInventionLedger(context.store, workspace, OPERATION);
  if (!loaded.ok) return loaded;
  const ledger = loaded.value;
  const stale = new Set(
    await changedBuildNodes(
      context.probe,
      workspace,
      ledger,
      Object.keys(ledger.nodes),
    ),
  );
  const statuses = inventionStatuses(ledger, stale);
  return ok(
    new Set(
      [...statuses].filter(([, s]) => s === "complete").map(([id]) => id),
    ),
  );
};

/**
 * Build what is still ready after dispatch: splits with an integration test that dispatch did not
 * take (and any other ready node with resolvable tests), through reverify with unbuilt nodes and
 * keep_going. Returns how many nodes became complete in this call.
 */
export const buildGlue = async (
  context: InventionServiceContext,
  workspace: string,
  signal?: AbortSignal,
): Promise<Result<number, AnalysisError>> => {
  const before = await completeNodes(context, workspace);
  if (!before.ok) return before;
  const rebuilt = await reverifyInWorkspace(
    context,
    reverifyInventionInputSchema.parse({
      workspace,
      include_unbuilt: true,
      keep_going: true,
    }),
    signal,
  );
  if (!rebuilt.ok) return rebuilt;
  const after = await completeNodes(context, workspace);
  if (!after.ok) return after;
  return ok([...after.value].filter((id) => !before.value.has(id)).length);
};
