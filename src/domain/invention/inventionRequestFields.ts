import { z } from "zod";
import * as L from "./inventionLedger.js";
import * as P from "../localPath.js";

const [, , { shape: unit }] = L.inventionDecisionSchema.options;

/** Absolute workspace directory of an invention. */
export const workspace = P.absoluteLocalPathStringSchema.describe(
  "Absolute path of the invention's workspace directory. Its files live there and its ledger is .ia/invention.json inside it.",
);

/** Dotted node id from the tree. */
export const nodeId = L.inventionNodeIdSchema.describe(
  "Dotted node id from the tree, such as 1 for the root or 1.2.1 for the first child of the second child.",
);

/** One to 32 cited sources, as the ledger bounds them. */
export const sources = L.inventionSourcesSchema.describe(
  "One to 32 citations; mark each observed (seen in a tool result), derived (computed from observations) or inferred (guessed).",
);

/** Builds a bounded list of workspace-relative paths, empty by default. */
export const relativePaths = (what: string, maximum = 64) =>
  z
    .array(P.localPathStringSchema.max(1024))
    .max(maximum)
    .default([])
    .describe(
      `Up to ${maximum} paths relative to the workspace listing ${what}.`,
    );

/** Ids of earlier nodes a unit or split imports, empty by default. */
export const dependsOn = unit.depends_on
  .default([])
  .describe("Ids of earlier nodes it imports.");

/** One child of a split. */
export const child = z.strictObject({
  title: L.inventionText(200).describe("Short title of this child node."),
  goal: L.inventionText(4000).describe("What this child must achieve."),
});

/** Optional guard that refuses a call against a stale ledger. */
export const expectedRevision = z
  .int()
  .min(1)
  .exactOptional()
  .describe(
    "Refuse the call unless the ledger is at this revision; use it when several builders share a workspace.",
  );
