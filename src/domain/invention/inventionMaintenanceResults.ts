import { z } from "zod";
import { inventionSpendSchema } from "./inventionSpend.js";
import { inventionExistingSourceSchema } from "./inventionExistingSource.js";
import { reviewerConfigSchema } from "./inventionReviewConfig.js";
import { planPanelSchema, plannedPanelSchema } from "./inventionPlanPanel.js";
import { leafReviewSchema } from "./inventionLeafReview.js";
import { stalledSchema } from "./inventionRunFault.js";
import { testLimitsSchema } from "./inventionTimeLimits.js";
import { completenessSchema } from "./inventionCompleteness.js";
import { defectsViewSchema } from "./inventionDefectsView.js";
import { hardenResultSchema } from "./inventionHardenRounds.js";
import { repairResultSchema } from "./inventionRepairRequests.js";
import { nestedSchema, spendByKindSchema } from "./inventionNestedRuns.js";

const count = z.int().min(0);

/** The workspace config the configure tool writes or previews. */
export const workspaceConfigSchema = z.strictObject({
  reviewer: reviewerConfigSchema.exactOptional(),
  test_limits: testLimitsSchema.exactOptional(),
  test_runner: z
    .strictObject({
      command: z.array(z.string()),
      focused_command: z.array(z.string()).exactOptional(),
      focused_pattern: z.string().exactOptional(),
      exclusive: z.enum(["focused", "all"]).exactOptional(),
      batch: z
        .strictObject({
          command: z.array(z.string()).exactOptional(),
          args: z.array(z.string()),
          format: z.enum(["vitest-json", "jest-json", "junit"]),
        })
        .exactOptional(),
    })
    .exactOptional(),
  builder: z
    .strictObject({
      command: z.array(z.string()).exactOptional(),
      preset: z.literal("claude").exactOptional(),
      model: z.string().exactOptional(),
      small_model: z.string().exactOptional(),
      small_loc: z.int().min(1).max(120).exactOptional(),
      max_run_usd: z.number().positive().max(1000).exactOptional(),
      concurrency: count,
      timeout_ms: count,
      attempts: count,
    })
    .refine(
      (builder) =>
        (builder.command === undefined) !== (builder.preset === undefined),
      "exactly one of command and preset",
    )
    .exactOptional(),
  planner: z
    .strictObject({
      command: z.array(z.string()).exactOptional(),
      preset: z.literal("claude").exactOptional(),
      model: z.string().exactOptional(),
      small_model: z.string().exactOptional(),
      small_depth: z.int().min(1).max(16).exactOptional(),
      max_run_usd: z.number().positive().max(1000).exactOptional(),
      timeout_ms: count,
      attempts: count,
      concurrency: count.exactOptional(),
      panel: planPanelSchema.exactOptional(),
    })
    .refine(
      (planner) =>
        (planner.command === undefined) !== (planner.preset === undefined),
      "exactly one of command and preset",
    )
    .exactOptional(),
  registries: z
    .array(z.enum(["npm", "pypi", "crates", "github"]))
    .exactOptional(),
});

/** Where the extend and adopt tools place each new file. */
export const placementsSchema = z.array(
  z.strictObject({
    path: z.string(),
    anchor: z.string(),
    side: z.enum(["after", "before"]),
    leaf_id: z.string(),
    title: z.string(),
    goal: z.string(),
    depends_on: z.array(z.string()),
  }),
);

/** The nodes reverify rebuilt, in completion order. */
export const rebuiltSchema = z.array(
  z.strictObject({ node_id: z.string(), passed: z.boolean() }),
);

/** The exact site of a mutant: column, and the text the edit replaced and what it put there. Optional so older rows parse. */
export const siteFields = {
  column: z.int().min(1).exactOptional(),
  original: z.string().max(400).exactOptional(),
  replacement: z.string().max(400).exactOptional(),
};

/** A mutant the sandboxed check saw survive but a serial re-run in the workspace killed. */
export const unconfirmedSchema = z.strictObject({
  file: z.string().min(1).max(1024),
  line: z.int().min(1),
  operator: z.string().min(1).max(64),
  ...siteFields,
  reason: z.string().min(1).max(500),
});

/** The mutation score of each surveyed node. */
export const surveySchema = z.array(
  z.strictObject({
    node_id: z.string(),
    mutants: count,
    killed: count,
    score: z.number().min(0).max(1).nullable(),
    weak: z.boolean(),
    unconfirmed: z.array(unconfirmedSchema).exactOptional(),
  }),
);

/** The leaves adopt drafted from source, with their discovered tests. */
export const adoptedSchema = z.array(
  z.strictObject({
    leaf_id: z.string(),
    path: z.string(),
    tests: z.array(z.string()),
  }),
);

/** The nodes a change since a git ref touches. */
export const impactSchema = z.strictObject({
  files: z.array(z.string()),
  changed: z.array(z.string()),
  rebuild: z.array(z.string()),
  rebuild_if_interface_changes: z.array(z.string()),
});

/** What a preview found that apply would refuse, node by node. */
export const wouldRefuseSchema = z.array(
  z.strictObject({ node_id: z.string(), reason: z.string() }),
);

/** Each leaf or glued split the dispatch tool built, and how it ended. */
export const dispatchedSchema = z.array(
  z.strictObject({
    review: leafReviewSchema.exactOptional(),
    stalled: stalledSchema.exactOptional(),
    node_id: z.string(),
    attempts: count,
    passed: z.boolean(),
    reason: z.string().exactOptional(),
    log: z.string().exactOptional(),
    spend: inventionSpendSchema.exactOptional(),
    removed: z.array(z.string()).exactOptional(),
    unattributed: z.array(z.string()).exactOptional(),
    models: z.array(z.string()).exactOptional(),
    not_started: z.literal(true).exactOptional(),
    decision_fault: z.literal(true).exactOptional(),
    glue: z.literal(true).exactOptional(),
    spend_by_model: z.record(z.string(), inventionSpendSchema).exactOptional(),
  }),
);

/** Each node the plan tool handed to the planner, and what it decided. */
export const plannedSchema = z.array(
  z.strictObject({
    panel: plannedPanelSchema.exactOptional(),
    stalled: stalledSchema.exactOptional(),
    node_id: z.string(),
    attempts: count,
    decided: z
      .enum(["split", "atomic_fact", "buildable", "blocked"])
      .nullable(),
    reason: z.string().exactOptional(),
    spend: inventionSpendSchema.exactOptional(),
    /** The spend of each attempt's model; absent for an explicit planner command. */
    spend_by_model: z.record(z.string(), inventionSpendSchema).exactOptional(),
    model: z.string().exactOptional(),
    not_started: z.literal(true).exactOptional(),
  }),
);

/** Every existing-software leaf: what it is, its version or pin, license and dependents. */
export const billOfMaterialsSchema = z.array(
  z.strictObject({
    node_id: z.string(),
    source: inventionExistingSourceSchema,
    license: z.string().exactOptional(),
    pinned: z.boolean(),
    dependents: z.array(z.string()),
  }),
);

/** Existing software that may already do a node's job. */
export const priorArtSchema = z.array(
  z.strictObject({
    source: inventionExistingSourceSchema,
    provides: z.string(),
    why: z.string(),
  }),
);

/** One existing-software candidate for a node's job. */
export type InventionPriorArt = z.infer<typeof priorArtSchema>[number];

/** Reports included only when the corresponding workflow ran. */
export const workflowReports = {
  completeness: completenessSchema.exactOptional(),
  defects: defectsViewSchema.exactOptional(),
  harden: hardenResultSchema.exactOptional(),
  repair: repairResultSchema.exactOptional(),
  nested: nestedSchema.exactOptional(),
  spend_by_kind: spendByKindSchema.exactOptional(),
};
