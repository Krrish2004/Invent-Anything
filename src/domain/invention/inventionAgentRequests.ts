import { z } from "zod";
import * as F from "./inventionRequestFields.js";
import * as P from "../localPath.js";
import {
  gatherExtraFields,
  gatherRequestProblem,
} from "./inventionGatherFields.js";

const agent = z
  .string()
  .min(1)
  .max(64)
  .describe("Name of the builder agent, 1 to 64 characters.");

/** Input of the tool that drafts knowledge from REA evidence, workspace source or a C header. */
export const gatherInventionKnowledgeInputSchema = z
  .strictObject({
    workspace: F.workspace,
    node_id: F.nodeId,
    target: P.absoluteLocalPathStringSchema
      .exactOptional()
      .describe("Absolute path of an artifact to analyze with REA."),
    evidence_bundle: P.absoluteLocalPathStringSchema
      .exactOptional()
      .describe("Absolute path of an exported REA evidence bundle."),
    source: P.localPathStringSchema
      .max(1024)
      .exactOptional()
      .describe("Workspace-relative source file or folder to draft from."),
    ...gatherExtraFields,
    apply: z
      .boolean()
      .default(false)
      .describe("True to record the draft as the node's knowledge."),
    depth: z
      .int()
      .min(0)
      .max(3)
      .default(0)
      .describe(
        "Levels of REA's suggested next probes to follow on a target, 0 to 3.",
      ),
    prior_art: z
      .boolean()
      .default(false)
      .describe(
        "True to also list existing software using local dependency, package and executable metadata, plus any registries explicitly configured in .ia/config.json.",
      ),
    expected_revision: F.expectedRevision,
  })
  .superRefine((request, context) => {
    const problem = gatherRequestProblem(request);
    if (problem !== undefined)
      context.addIssue({
        code: "custom",
        message: problem.message,
        path: [...problem.path],
      });
  });

/** Input of the tool that claims or releases a node for one builder agent. */
export const claimInventionNodeInputSchema = z
  .strictObject({
    workspace: F.workspace,
    agent,
    node_id: F.nodeId.exactOptional(),
    release: z
      .boolean()
      .default(false)
      .describe("True to release the agent's claim on node_id."),
    ttl_ms: z
      .int()
      .min(60_000)
      .max(86_400_000)
      .default(1_800_000)
      .describe("Milliseconds the claim lasts, 60000 to 86400000."),
  })
  .refine((v) => !v.release || v.node_id !== undefined, {
    message: "release requires node_id.",
    path: ["node_id"],
  });

/** Input of the tool that publishes passing leaves to a catalog. */
export const publishInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  catalog: P.absoluteLocalPathStringSchema.describe(
    "Absolute path of the catalog file to append to.",
  ),
});

/** Input of the tool that searches a catalog. */
export const searchInventionCatalogInputSchema = z.strictObject({
  catalog: P.absoluteLocalPathStringSchema.describe(
    "Absolute path of the catalog file to search.",
  ),
  query: z
    .string()
    .min(1)
    .max(500)
    .describe("Words to look for, 1 to 500 characters."),
  limit: z
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe("Most matches to return, 1 to 50."),
});

/** Parsed input of the publish tool. */
export type PublishInventionInput = z.output<
  typeof publishInventionInputSchema
>;
/** Parsed input of the catalog search tool. */
export type SearchInventionCatalogInput = z.output<
  typeof searchInventionCatalogInputSchema
>;
