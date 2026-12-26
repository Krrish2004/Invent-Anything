import { z } from "zod";
import { inventionSpendSchema } from "./inventionSpend.js";
import { inventionArchitectureSchema } from "./inventionArchitecture.js";
import { INVENTION_ACTIONS } from "./inventionNextAction.js";
import { INVENTION_NODE_STATUSES } from "./inventionStatus.js";
import {
  inventionBuildSchema,
  inventionKnowledgeSchema,
  inventionNodeSchema,
  inventionText,
} from "./inventionLedger.js";
import { inventionClaimSchema } from "./inventionClaims.js";
import { inventionCatalogEntrySchema } from "./inventionCatalog.js";
import type { InventionWave } from "./inventionWaves.js";
import * as M from "./inventionMaintenanceResults.js";

const count = z.int().min(0);

/** One node summarized for listings. */
export const inventionRowSchema = z.strictObject({
  node_id: z.string(),
  title: z.string(),
  kind: z.enum(["undecided", "split", "atomic_fact", "buildable", "blocked"]),
  status: z.enum(INVENTION_NODE_STATUSES),
  loc: count.nullable(),
});

/** The outcome of running a node's test command. */
export const inventionTestRunSchema = z.strictObject({
  exit_code: z.int().nullable(),
  duration_ms: count,
  timed_out: z.boolean(),
  output_tail: z.string(),
  batched: z.literal(true).exactOptional(),
});

/** A test run plus whether the build passed and its line count. */
export const inventionBuildReportSchema = inventionTestRunSchema.extend({
  passed: z.boolean(),
  loc: count,
  interface_id: inventionBuildSchema.shape.interface_id,
  mutation: inventionBuildSchema.shape.mutation,
  spilled: z.boolean().exactOptional(),
  reused_from: inventionBuildSchema.shape.reused_from,
  mounted_from: inventionBuildSchema.shape.mounted_from,
});

const wavesSchema = z.array(
  z.strictObject({
    wave: z.int().min(1),
    node_ids: z.array(z.string()),
    estimated_loc: count,
  }),
) satisfies z.ZodType<InventionWave[]>;

const gatheredSchema = z.strictObject({
  bundle: z.string().exactOptional(),
  draft: inventionKnowledgeSchema.extend({ how_it_works: inventionText(4000) }),
  gaps: z.array(z.string()),
  records: count,
});

const progressSchema = z.strictObject({
  nodes: count,
  leaves: count,
  max_depth: count,
  needs_knowledge: count,
  needs_decision: count,
  needs_resolution: count,
  blocked: count,
  waiting: count,
  ready_to_build: count,
  stale: count.exactOptional(),
  complete: count,
  estimated_loc: count,
  built_loc: count,
  estimate_ratio: z.number().min(0).nullable(),
  estimate_ratios: z
    .strictObject({
      overall: z.number().min(0).nullable(),
      by_language: z.record(z.string(), z.number().min(0)),
      by_area: z.record(z.string(), z.number().min(0)),
    })
    .exactOptional(),
});

/** A node suggested by the proposal tool, not yet in the ledger. */
export const inventionProposedNodeSchema = z.strictObject({
  node_id: z.string(),
  title: z.string(),
  goal: z.string(),
  kind: z.enum(["split", "buildable", "undecided"]),
  file: z.string().exactOptional(),
  estimated_loc: count.exactOptional(),
  glue: z.string().exactOptional(),
  files: z.array(z.string()).exactOptional(),
  depends_on: z.array(z.string()).exactOptional(),
});

const verdictSchema = z.strictObject({
  kind: z.enum(["open", "buildable_now", "bounded", "complete"]),
  constraints: z.array(z.string()),
  remaining_estimated_loc: count,
});

/** Whether the invention is open, buildable now, bounded by blockers, or complete. */
export type InventionVerdict = z.output<typeof verdictSchema>;

const eventRowSchema = z.strictObject({
  revision: z.int(),
  at: z.string(),
  operation: z.string(),
  node_id: z.string().nullable(),
});

const nextSchema = z.strictObject({
  action: z.enum(INVENTION_ACTIONS),
  node_id: z.string(),
  title: z.string(),
  goal: z.string(),
  guidance: z.string(),
});

const catalogMatches = z.array(inventionCatalogEntrySchema);

/** The result of the catalog search tool, which has no ledger. */
export const inventionCatalogSearchResultSchema = z.strictObject({
  catalog_matches: catalogMatches,
});

/** What the configure tool returns: the config written or previewed and why; no invention is needed. */
export const inventionConfigureResultSchema = z.strictObject({
  config: M.workspaceConfigSchema,
  reasons: z.array(z.string()),
});

/** Inferred type of {@link inventionConfigureResultSchema}. */
export type InventionConfigureResult = z.infer<
  typeof inventionConfigureResultSchema
>;

/** The single output shape every invention tool returns. */
export const inventionResultSchema = z.strictObject({
  name: z.string(),
  revision: z.int(),
  phase: z.enum(["decomposing", "building", "blocked", "complete"]),
  progress: progressSchema,
  next: nextSchema,
  ready_to_build: z.array(z.string()),
  node: inventionRowSchema.exactOptional(),
  build: inventionBuildReportSchema.exactOptional(),
  rows: z.array(inventionRowSchema).exactOptional(),
  detail: z
    .strictObject({
      node: inventionNodeSchema,
      parent_glue: z.string().nullable(),
      upstream: z.array(inventionRowSchema),
    })
    .exactOptional(),
  modified_nodes: z.array(z.string()).exactOptional(),
  verdict: verdictSchema.exactOptional(),
  advice: z.array(z.string()).exactOptional(),
  limitations: z.array(z.string()).exactOptional(),
  reference_limitations: z.array(z.string()).exactOptional(),
  brief: z.string().exactOptional(),
  diagram: z.string().exactOptional(),
  events: z.array(eventRowSchema).exactOptional(),
  proposal: z.array(inventionProposedNodeSchema).exactOptional(),
  gathered: gatheredSchema.exactOptional(),
  waves: wavesSchema.exactOptional(),
  unschedulable: z.array(z.string()).exactOptional(),
  claim: inventionClaimSchema.exactOptional(),
  claims: z.array(inventionClaimSchema).exactOptional(),
  report: z.string().exactOptional(),
  /** invent: this run's tally for the builder's `small_model`, when it ran at least once. */
  small_model_passes: z
    .strictObject({
      model: z.string(),
      passed: count,
      runs: count,
    })
    .exactOptional(),
  /** invent and dispatch: the leaf size, in lines, that starts on the builder's small model, and why. */
  small_loc_used: z
    .strictObject({
      limit: z.int().min(1).max(120),
      reason: z.string().max(300),
    })
    .exactOptional(),
  /** invent and plan: the depth at which the planner's small model started, and why. */
  small_depth_used: z
    .strictObject({
      depth: z.int().min(1).max(16),
      reason: z.string().max(300),
    })
    .exactOptional(),
  catalog_matches: catalogMatches.exactOptional(),
  published: count.exactOptional(),
  placements: M.placementsSchema.exactOptional(),
  added_dependencies: z
    .array(z.strictObject({ node_id: z.string(), on: z.string() }))
    .exactOptional(),
  rebuilt: M.rebuiltSchema.exactOptional(),
  remaining: z.array(z.string()).exactOptional(),
  survey: M.surveySchema.exactOptional(),
  briefs: z.array(z.string()).exactOptional(),
  adopted: M.adoptedSchema.exactOptional(),
  junit: z.string().exactOptional(),
  plan: z.string().exactOptional(),
  architecture: inventionArchitectureSchema.exactOptional(),
  impact: M.impactSchema.exactOptional(),
  html: z.string().exactOptional(),
  subtree_digest: z.string().nullable().exactOptional(),
  config: M.workspaceConfigSchema.exactOptional(),
  reasons: z.array(z.string()).exactOptional(),
  tidied: z.array(z.string()).exactOptional(),
  would_refuse: M.wouldRefuseSchema.exactOptional(),
  dispatched: M.dispatchedSchema.exactOptional(),
  planned: M.plannedSchema.exactOptional(),
  bill_of_materials: M.billOfMaterialsSchema.exactOptional(),
  prior_art: M.priorArtSchema.exactOptional(),
  verification: z
    .strictObject({
      ok: z.boolean(),
      problems: z.array(z.string()),
      unowned_files: z.array(z.string()).exactOptional(),
    })
    .exactOptional(),
  /** invent and verify_invention (whole_suite): one run of the workspace's whole test suite. */
  whole_suite: z
    .strictObject({
      passed: z.boolean(),
      exit_code: z.int(),
      output_tail: z.string(),
    })
    .exactOptional(),
  spend: inventionSpendSchema.exactOptional(),
  ...M.workflowReports,
  removed: z.array(z.string()).exactOptional(),
});

/** A summarized node row. */
export type InventionRow = z.infer<typeof inventionRowSchema>;
/** A test run outcome. */
export type InventionTestRun = z.infer<typeof inventionTestRunSchema>;
/** A build report. */
export type InventionBuildReport = z.infer<typeof inventionBuildReportSchema>;
/** A proposed node. */
export type InventionProposedNode = z.infer<typeof inventionProposedNodeSchema>;
/** The catalog search result. */
export type InventionCatalogSearchResult = z.infer<
  typeof inventionCatalogSearchResultSchema
>;
/** The invention tool result. */
export type InventionResult = z.infer<typeof inventionResultSchema>;
