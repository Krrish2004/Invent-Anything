import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { inferRunner } from "../../domain/invention/inventionRunnerInference.js";
import { ok, type Result } from "../../domain/result.js";
import { ADOPT_OPERATION } from "./InventionAdoptLeaves.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** Detect and, when `apply`, write a test runner if the workspace has none; returns the reasons found. */
export const ensureRunner = async (
  context: InventionServiceContext,
  workspace: string,
  apply: boolean,
): Promise<Result<string[], AnalysisError>> => {
  const { store, probe } = context;
  if (store.readConfig === undefined || probe.runnerFacts === undefined)
    return ok([]);
  const config = await store.readConfig(workspace, ADOPT_OPERATION);
  if (!config.ok) return config;
  if (config.value.test_runner !== undefined) return ok([]);
  const facts = await probe.runnerFacts(workspace, ADOPT_OPERATION);
  if (!facts.ok) return facts;
  const inferred = inferRunner(facts.value);
  if (apply && inferred.test_runner !== undefined && store.writeConfig) {
    const written = await store.writeConfig(
      workspace,
      { ...config.value, test_runner: inferred.test_runner },
      ADOPT_OPERATION,
    );
    if (!written.ok) return written;
  }
  return ok(inferred.reasons);
};
