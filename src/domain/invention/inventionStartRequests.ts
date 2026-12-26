import { z } from "zod";
import * as F from "./inventionRequestFields.js";
import * as L from "./inventionLedger.js";
import * as P from "../localPath.js";

/** Input of the tool that starts an invention. */
export const startInventionInputSchema = z.strictObject({
  workspace: F.workspace,
  name: L.inventionText(200).describe("Name of the thing to invent."),
  goal: L.inventionText(4000).describe("What the finished thing must do."),
  architecture_first: z
    .boolean()
    .exactOptional()
    .describe("Require the architecture to be ready before building."),
});

export type StartInventionInput = z.output<typeof startInventionInputSchema>;

/** Input of the tool that records what a node's subject is and does. */
export const recordInventionKnowledgeInputSchema = z.strictObject({
  workspace: F.workspace,
  node_id: F.nodeId,
  what_it_is: L.inventionText(4000).describe("What the node's subject is."),
  what_it_does: L.inventionText(4000).describe("What the node's subject does."),
  how_it_works: L.inventionText(4000)
    .exactOptional()
    .describe(
      "How it works or will be built: the third question of the method.",
    ),
  sources: F.sources,
  evidence_bundle: P.absoluteLocalPathStringSchema
    .exactOptional()
    .describe(
      "Exported REA evidence bundle that contains every cited evidence_id",
    ),
  expected_revision: F.expectedRevision,
});

/** Input of the tool that proposes a decomposition tree from existing source. */
export const proposeInventionTreeInputSchema = z.strictObject({
  workspace: F.workspace,
  source_dir: P.absoluteLocalPathStringSchema.describe(
    "Absolute directory of the existing source to decompose.",
  ),
  apply: z
    .boolean()
    .default(false)
    .describe("True to write the proposed tree into a fresh invention."),
  strategy: z
    .enum(["dependency", "directory"])
    .default("dependency")
    .describe(
      "dependency groups files by their imports; directory groups them by folder.",
    ),
});
