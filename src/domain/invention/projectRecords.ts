import { z } from "zod";
import { digestSchema } from "../digests.js";
import { evidenceSchema, providerSchema } from "../evidence.js";
import { jsonValueSchema } from "../jsonValue.js";
import { evidenceBundleSchema } from "../evidenceBundle.js";
import { absoluteLocalPathStringSchema } from "../localPath.js";
import { inventionArchitectureSchema } from "./inventionArchitecture.js";
import { defectRowSchema } from "./inventionDefects.js";
import { inventionEventSchema } from "./inventionEvents.js";
import {
  inventionLedgerSchema,
  inventionNodeIdSchema,
  inventionText,
} from "./inventionLedger.js";

export const projectWorkspace = absoluteLocalPathStringSchema;
export const projectRevision = z.int().positive();
export const projectRecordRevision = z.int().nonnegative();
export const projectId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u);
export const projectEvidenceId = z.string().regex(/^ev_[a-f0-9]{64}$/u);
export const projectDigest = digestSchema;
const notes = inventionText(4000);
const short = inventionText(512);
const at = z.iso.datetime({ offset: true });
const ids = z.array(projectId).max(128);
const nodeIds = z.array(inventionNodeIdSchema).max(128);
export const evidenceIds = z.array(projectEvidenceId).max(128);

export const sourceReference = z.strictObject({
  location: notes,
  version: short.optional(),
  section: short.optional(),
  sha256: projectDigest.optional(),
});

export const requirement = z.strictObject({
  id: projectId,
  source: sourceReference,
  obligation: notes,
  acceptance: notes,
  node_ids: nodeIds.default([]),
  evidence_ids: evidenceIds.default([]),
  disposition: z
    .enum(["required", "excluded", "approved_change"])
    .default("required"),
  scope_reason: notes.optional(),
});

const requirementVersion = z.strictObject({
  record_revision: projectRevision,
  ledger_revision: projectRevision,
  recorded_at: at,
  rows: z.array(requirement).max(2048),
});

export const unknownDraft = z.strictObject({
  id: projectId,
  question: notes,
  requirement_ids: ids.default([]),
  node_ids: nodeIds.default([]),
  evidence_ids: evidenceIds.default([]),
  reference_searches: z.array(notes).max(64).default([]),
  requested_from_user: notes.optional(),
  resolution_condition: notes,
  next_step: notes,
});

const unknownResolution = z.strictObject({
  verdict: z.enum(["resolved", "still_open"]),
  explanation: notes,
  evidence_ids: evidenceIds,
  ledger_revision: projectRevision,
  requirement_version: projectRevision.optional(),
  checked_at: at,
});

export const projectUnknown = unknownDraft.extend({
  updated_at: at,
  status: z.enum(["open", "resolved"]),
  resolution: unknownResolution.optional(),
});

const metric = z.strictObject({
  name: projectId,
  value: z.number().finite().nonnegative(),
  unit: short,
});

export const checkpointDraft = z.strictObject({
  id: projectId,
  requirement_ids: ids.min(1),
  workload: notes,
  environment: sourceReference,
  execution: z.enum(["real", "simulated", "untested"]),
  outcome: z.enum(["passed", "failed", "blocked"]),
  evidence_ids: evidenceIds.default([]),
  measurements: z.array(metric).max(64).default([]),
  limitations: z.array(notes).max(64).default([]),
});

const checkpoint = checkpointDraft.extend({
  ledger_revision: projectRevision,
  requirement_version: projectRevision,
  recorded_at: at,
});

export const attachment = z.strictObject({
  bundle_sha256: projectDigest,
  source_location: notes,
  reference: notes,
  evidence_ids: z.array(projectEvidenceId).max(2048),
});

export const projectRecords = z.strictObject({
  version: z.literal(1),
  record_revision: projectRecordRevision,
  requirement_versions: z.array(requirementVersion).max(256),
  unknowns: z.array(projectUnknown).max(2048),
  checkpoints: z.array(checkpoint).max(2048),
  attachments: z.array(attachment).max(128),
});

// Preserve REA-specific subject and manifest fields. The bundled REA reader
// authenticates the complete revisioned payload before use or publication.
const revisionedEvidence = z.looseObject({
  evidence_format: z.literal(2),
  evidence_id: projectEvidenceId,
  subject: z.looseObject({
    identity: z.looseObject({
      kind: z.string(),
      sha256: projectDigest.optional(),
      format: z.string().optional(),
    }),
    name: z.string().nullable(),
    local_path: z.string().nullable(),
  }),
  provider: providerSchema,
  predicate_type: z.string(),
  operation: z.string(),
  normalized_result: jsonValueSchema,
  confidence: evidenceSchema.shape.confidence,
  limitations: z.array(z.string()),
});
export const projectEvidence = z.union([revisionedEvidence, evidenceSchema]);
const projectEvidenceBundle = z.union([
  z.looseObject({
    evidence_format: z.literal(2),
    records: z.array(revisionedEvidence),
    unknowns: z.array(z.unknown()),
  }),
  evidenceBundleSchema,
]);
export type ProjectEvidenceBundle = z.output<typeof projectEvidenceBundle>;

export const portableProjectData = z.strictObject({
  format: z.literal("ia.project-bundle"),
  version: z.literal(1),
  ledger: inventionLedgerSchema,
  architecture: inventionArchitectureSchema,
  events: z.array(inventionEventSchema).max(20_000),
  records: projectRecords,
  open_defects: z.array(defectRowSchema).max(5000),
  evidence: z
    .array(
      z.strictObject({ sha256: projectDigest, bundle: projectEvidenceBundle }),
    )
    .max(128),
  tools: z
    .array(
      z.strictObject({
        id: projectId,
        artifact_sha256: projectDigest.optional(),
        source_sha256: projectDigest.optional(),
        status: z.enum(["admitted", "unavailable"]),
        reason: notes.optional(),
      }),
    )
    .max(256),
});

export const portableProject = z.strictObject({
  bundle_sha256: projectDigest,
  project: portableProjectData,
});

export type ProjectRecords = z.output<typeof projectRecords>;
export type Requirement = z.output<typeof requirement>;
export type Checkpoint = z.output<typeof checkpoint>;
export type PortableProject = z.output<typeof portableProject>;
