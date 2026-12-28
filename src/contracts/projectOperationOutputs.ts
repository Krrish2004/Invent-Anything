import { z } from "zod";
import { reviewResult } from "../domain/invention/coverageReview.js";
import { inventionArchitectureSchema } from "../domain/invention/inventionArchitecture.js";
import { inventionClaimSchema } from "../domain/invention/inventionClaims.js";
import {
  inventionNodeIdSchema,
  inventionNodeSchema,
  inventionSourceSchema,
} from "../domain/invention/inventionLedger.js";
import { inventionResultSchema } from "../domain/invention/inventionResults.js";
import {
  attachment,
  projectDigest,
  projectEvidence,
  projectId,
  projectRecordRevision,
  projectRecords,
  projectRevision,
  projectUnknown,
  requirement,
} from "../domain/invention/projectRecords.js";

const count = z.int().nonnegative();
const revisions = {
  revision: projectRevision,
  record_revision: projectRecordRevision,
};
const checkpoint = projectRecords.shape.checkpoints.element.loose();
const evidenceLink = attachment.loose();
const unknownRecord = projectUnknown.loose();

const replay = z.enum(["matched", "absent"]);
const archiveSummary = {
  ...revisions,
  bundle_sha256: projectDigest,
  project_name: z.string(),
  replay,
  evidence_bundles: count,
  requirements: count,
  checkpoints: count,
  applied: z.boolean(),
};

const contextFields = {
  ...revisions,
  workspace: z.string(),
  bundle_sha256: projectDigest.optional(),
};
const projectContext = z
  .union([
    z.looseObject({
      ...contextFields,
      name: z.string(),
      phase: inventionResultSchema.shape.phase,
      next: inventionResultSchema.shape.next.loose(),
      active_claims: z.array(inventionClaimSchema.loose()),
      requirements: count,
      latest_checkpoint: checkpoint.nullable(),
      evidence_count: count,
      replay: replay.optional(),
    }),
    z.looseObject({
      ...contextFields,
      architecture: inventionArchitectureSchema.loose(),
    }),
    z.looseObject({ ...contextFields, node: inventionNodeSchema.loose() }),
    z.looseObject({
      ...contextFields,
      total: count,
      matches: z
        .array(
          z.looseObject({
            node_id: inventionNodeIdSchema,
            field: z.enum([
              "what_it_is",
              "what_it_does",
              "how_it_works",
              "statement",
              "knowledge.sources",
              "decision.sources",
            ]),
            excerpt: z.string().max(320),
            source_index: count.optional(),
            basis: inventionSourceSchema.shape.basis.optional(),
            evidence_id: inventionSourceSchema.shape.evidence_id,
          }),
        )
        .max(500),
    }),
  ])
  .meta({ type: "object" });

const unknownRow = z.discriminatedUnion("origin", [
  unknownRecord.extend({
    origin: z.literal("project"),
    current_status: z.enum(["open", "resolved", "needs_recheck"]),
  }),
  z.looseObject({
    origin: z.literal("ledger"),
    node_id: inventionNodeIdSchema,
    question: z.string(),
    resolution_condition: z.string().nullable(),
  }),
  z.looseObject({
    origin: z.literal("defect"),
    id: z.string(),
    question: z.string(),
    node_id: z.string().optional(),
    reason: z.string().optional(),
  }),
]);
const unknownMutation = z.looseObject({
  ...revisions,
  unknown: unknownRecord,
});

export const projectOperationOutputs = {
  attach_project_evidence: z.looseObject({
    attachment: evidenceLink,
    record_revision: projectRecordRevision,
  }),
  export_project_bundle: z.looseObject({
    ...archiveSummary,
    destination: z.string(),
  }),
  import_project_bundle: z.looseObject(archiveSummary),
  get_project_evidence: z.looseObject({
    evidence: projectEvidence,
    sources: z.array(evidenceLink),
  }),
  get_project_context: projectContext,
  project_session: z.looseObject({
    workspace: z.string(),
    selection: z
      .looseObject({
        workspace: z.string(),
        revision: projectRevision,
        node_id: inventionNodeIdSchema.optional(),
        requirement_id: projectId.optional(),
        bundle_sha256: projectDigest.optional(),
        selected_at: z.iso.datetime({ offset: true }),
      })
      .nullable(),
  }),
  reset_project_session: z.looseObject({
    workspace: z.string(),
    selection: z.null(),
    reset: z.boolean(),
  }),
  compare_project_revisions: z.looseObject({
    from_revision: projectRevision,
    to_revision: projectRevision,
    added: z.array(inventionNodeIdSchema),
    removed: z.array(inventionNodeIdSchema),
    changed: z.array(
      z.looseObject({
        node_id: inventionNodeIdSchema,
        fields: z.array(z.string()),
      }),
    ),
  }),
  compare_product_versions: z.looseObject({
    baseline: checkpoint,
    candidate: checkpoint,
    comparable: z.boolean(),
    metrics: z.array(
      z.looseObject({
        name: z.string(),
        unit: z.string(),
        baseline: z.number(),
        candidate: z.number(),
        delta: z.number(),
      }),
    ),
    limitation: z.string(),
  }),
  list_project_unknowns: z.looseObject({
    revision: projectRevision,
    total: count,
    unknowns: z.array(unknownRow),
    skipped_defect_rows: z
      .array(z.looseObject({ line: z.int().positive(), reason: z.string() }))
      .optional(),
  }),
  record_project_unknown: unknownMutation,
  update_project_unknown: unknownMutation,
  verify_project_unknown: unknownMutation,
  build_requirement_ledger: z.looseObject({
    ...revisions,
    requirement_version: projectRevision,
    requirements: count,
    restore: z
      .looseObject({
        from_record_revision: projectRevision,
        mode: z.enum(["preview", "apply"]),
        added: z.array(projectId),
        removed: z.array(projectId),
        changed: z.array(projectId),
      })
      .optional(),
  }),
  evaluate_requirement_coverage: z.looseObject({
    ...revisions,
    requirement_version: projectRevision.nullable(),
    total: count,
    counts: z.record(z.string(), count),
    findings: z.array(
      z.strictObject({ status: z.string(), count, action: z.string() }),
    ),
    review: reviewResult.optional(),
    requirements: z.array(
      requirement.loose().extend({
        status: z.string(),
        missing_nodes: z.array(inventionNodeIdSchema),
        open_unknowns: z.array(projectId),
        checkpoints: z.array(projectId),
      }),
    ),
    limitation: z.string(),
  }),
  find_changed_requirements: z.looseObject({
    revision: projectRevision,
    from_record_revision: projectRecordRevision,
    to_record_revision: projectRecordRevision,
    added: z.array(projectId),
    removed: z.array(projectId),
    changed: z.array(projectId),
    changed_fields: z.array(
      z.looseObject({ id: projectId, fields: z.array(z.string()) }),
    ),
  }),
  record_acceptance_checkpoint: z.looseObject({ ...revisions, checkpoint }),
  list_acceptance_checkpoints: z.looseObject({
    revision: projectRevision,
    checkpoints: z.array(checkpoint),
    total: count,
  }),
};
