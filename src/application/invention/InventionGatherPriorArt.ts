import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionNode } from "../../domain/invention/inventionLedger.js";
import type { InventionPriorArt } from "../../domain/invention/inventionMaintenanceResults.js";
import { priorArtWords } from "../../domain/invention/inventionPriorArtWords.js";
import { err, type Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

/** List existing software that may already do a node's job, from its title and goal. */
export const priorArtForNode = async (
  context: InventionServiceContext,
  workspace: string,
  node: InventionNode,
  operation: string,
): Promise<Result<readonly InventionPriorArt[], AnalysisError>> => {
  const { priorArt } = context.probe;
  if (priorArt === undefined)
    return err(
      new AnalysisInputError(
        operation,
        {
          userMessage:
            "This server cannot look for prior art: the probe lacks priorArt.",
        },
        [{ path: ["prior_art"], reason: "invalid_value" }],
      ),
    );
  let registries: readonly ("npm" | "pypi" | "crates" | "github")[] = [];
  if (context.store.readConfig !== undefined) {
    const config = await context.store.readConfig(workspace, operation);
    if (!config.ok) return config;
    registries = config.value.registries ?? [];
  }
  return priorArt.call(
    context.probe,
    workspace,
    { words: priorArtWords(node.title, node.goal), registries },
    operation,
  );
};

/** True when the request names no target, bundle, source or header: only prior art is wanted. */
export const wantsOnlyPriorArt = (request: {
  readonly target?: string | undefined;
  readonly evidence_bundle?: string | undefined;
  readonly source?: string | undefined;
  readonly header?: string | undefined;
}): boolean =>
  request.target === undefined &&
  request.evidence_bundle === undefined &&
  request.source === undefined &&
  request.header === undefined;
