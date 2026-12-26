import type { z } from "zod";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { configureInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import type { InventionConfigureResult } from "../../domain/invention/inventionResults.js";
import { inferRunner } from "../../domain/invention/inventionRunnerInference.js";
import { err, ok, type Result } from "../../domain/result.js";
import { echoBuilder, echoPlanner } from "./InventionConfigureEcho.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";
import { exclusive } from "./InventionServiceSupport.js";

const OPERATION = "configure_invention";

type Request = z.output<typeof configureInventionInputSchema>;
type Outcome = Promise<Result<InventionConfigureResult, AnalysisError>>;
type Chosen = { config: InventionWorkspaceConfig; reasons: string[] };

const refuse = (userMessage: string, path: string): AnalysisInputError =>
  new AnalysisInputError(OPERATION, { userMessage }, [
    { path: [path], reason: "invalid_value" },
  ]);

const given = (request: Request): InventionWorkspaceConfig => ({
  ...(request.test_runner !== undefined && {
    test_runner: request.test_runner,
  }),
  ...(request.builder !== undefined && { builder: request.builder }),
  ...(request.planner !== undefined && { planner: request.planner }),
  ...(request.reviewer !== undefined && { reviewer: request.reviewer }),
  ...(request.registries !== undefined && { registries: request.registries }),
  ...(request.test_limits !== undefined && {
    test_limits: request.test_limits,
  }),
});

const choose = async (
  context: InventionServiceContext,
  request: Request,
): Promise<Result<Chosen, AnalysisError>> => {
  const explicit = given(request);
  if (request.test_runner !== undefined)
    return ok({ config: explicit, reasons: ["test runner given explicitly"] });
  if (!request.detect) {
    if (Object.keys(explicit).length > 0)
      return ok({ config: explicit, reasons: ["config fields given"] });
    return err(
      refuse("Give test_runner, or set detect to infer one.", "test_runner"),
    );
  }
  const { runnerFacts } = context.probe;
  if (runnerFacts === undefined)
    return err(refuse("This probe cannot read runner facts.", "detect"));
  const facts = await runnerFacts(request.workspace, OPERATION);
  if (!facts.ok) return facts;
  const { test_runner, reasons } = inferRunner(facts.value);
  return ok({
    config: { ...explicit, ...(test_runner !== undefined && { test_runner }) },
    reasons,
  });
};

/** The given fields laid over the config already on disk, which keeps every field not given. */
const merged = async (
  context: InventionServiceContext,
  workspace: string,
  config: InventionWorkspaceConfig,
): Promise<Result<InventionWorkspaceConfig, AnalysisError>> => {
  const { readConfig } = context.store;
  if (readConfig === undefined) return ok(config);
  const existing = await readConfig(workspace, OPERATION);
  return existing.ok ? ok({ ...existing.value, ...config }) : existing;
};

const resultConfig = (
  config: InventionWorkspaceConfig,
): InventionConfigureResult["config"] => {
  const {
    test_runner: runner,
    builder,
    planner,
    reviewer,
    registries,
    test_limits,
  } = config;
  return {
    ...(runner !== undefined && {
      test_runner: {
        command: [...runner.command],
        ...(runner.focused_command !== undefined && {
          focused_command: [...runner.focused_command],
        }),
        ...(runner.focused_pattern !== undefined && {
          focused_pattern: runner.focused_pattern,
        }),
        ...(runner.exclusive !== undefined && { exclusive: runner.exclusive }),
        ...(runner.batch !== undefined && {
          batch: {
            ...(runner.batch.command !== undefined && {
              command: [...runner.batch.command],
            }),
            args: [...runner.batch.args],
            format: runner.batch.format,
          },
        }),
      },
    }),
    ...(builder !== undefined && { builder: echoBuilder(builder) }),
    ...(planner !== undefined && { planner: echoPlanner(planner) }),
    ...(reviewer !== undefined && { reviewer }),
    ...(registries !== undefined && { registries: [...registries] }),
    ...(test_limits !== undefined && { test_limits }),
  };
};

/** Preview or write the workspace's `.ia/config.json`, with the test runner given or detected. */
export const configureInWorkspace = async (
  context: InventionServiceContext,
  request: Request,
): Outcome => {
  const { writeConfig } = context.store;
  if (request.apply && writeConfig === undefined)
    return err(refuse("This store cannot write a config.", "apply"));
  const chosen = await choose(context, request);
  if (!chosen.ok) return chosen;
  const { workspace } = request;
  const configure = async (): Outcome => {
    const combined = await merged(context, workspace, chosen.value.config);
    if (!combined.ok) return combined;
    const config = combined.value;
    if (request.apply && writeConfig !== undefined) {
      const written = await writeConfig(workspace, config, OPERATION);
      if (!written.ok) return written;
    }
    return ok({ config: resultConfig(config), reasons: chosen.value.reasons });
  };
  // Hold the lock across the read and write so concurrent calls retain each other's fields.
  return request.apply
    ? exclusive(
        context.store,
        context.queue,
        { operation: OPERATION, workspace },
        configure,
      )
    : configure();
};
