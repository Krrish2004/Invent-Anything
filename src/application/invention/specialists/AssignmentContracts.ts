import { isAbsolute } from "node:path";
import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[\w.:/-]+$/u);
const note = z.string().min(1).max(4096);
const notes = z.array(note).max(96);
const identifiers = z
  .array(id)
  .max(96)
  .refine((items) => new Set(items).size === items.length);
const version = z.int().nonnegative();
const workspace = z
  .string()
  .min(1)
  .max(4096)
  .refine(isAbsolute, "Expected an absolute workspace path.");
const envelope = {
  protocol_version: z.literal(1).default(1),
  request_id: id,
  assignment_id: id,
  workspace,
};
const mutating = {
  ...envelope,
  epoch: version,
  expected_version: version,
};

const fields = z.record(z.string().min(1).max(256), z.json());
const IMAGE_BYTES = 512 * 1024;
const image = z.strictObject({
  media_type: z.enum(["image/png", "image/jpeg"]),
  data_base64: z
    .string()
    .min(4)
    .max(Math.ceil(IMAGE_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/u)
    .refine(
      (value) =>
        value.length % 4 === 0 &&
        Buffer.byteLength(value, "base64") <= IMAGE_BYTES,
      "Expected a base64 image no larger than 512 KiB.",
    ),
});

const visibleSnapshot = z.strictObject({
  images: z.array(image).max(1).optional(),
  observations: notes.optional(),
  artifact_refs: notes.optional(),
  evidence_refs: notes.optional(),
  outstanding: identifiers.optional(),
  checks: notes.optional(),
});

const action = z.strictObject({
  kind: z.literal("action"),
  operation: id,
  arguments: fields,
});
export const assignmentFinishSchema = z.strictObject({
  kind: z.literal("finish"),
  deliverables: notes,
  checks: notes,
  outstanding: identifiers,
  evidence_refs: notes,
});

export const assignmentDecisionSchema = z.discriminatedUnion("kind", [
  action,
  assignmentFinishSchema,
]);

const effectOutcome = z.enum([
  "committed",
  "confirmed_absent",
  "partial",
  "uncertain",
]);
const effectReceipt = {
  effect_id: id,
  outcome: effectOutcome,
  receipt: note,
  observations: notes.optional(),
  resource_receipts: z
    .array(
      z.strictObject({
        resource: note,
        outcome: effectOutcome,
        receipt: note,
      }),
    )
    .max(96)
    .optional(),
};
const effectBinding = {
  logical_action_id: id.optional(),
  resource: note.optional(),
  precondition_digest: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
};

const event = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("advance"), ...effectBinding }),
  z.strictObject({ kind: z.literal("pre_decision"), view: visibleSnapshot }),
  z.strictObject({
    kind: z.literal("action"),
    decision: assignmentDecisionSchema,
    ...effectBinding,
  }),
  z.strictObject({ kind: z.literal("dispatch"), effect_id: id }),
  z.strictObject({ kind: z.literal("observation"), ...effectReceipt }),
  z.strictObject({
    kind: z.literal("reconcile"),
    ...effectReceipt,
    fenced: z.literal(true),
  }),
  z.strictObject({ kind: z.literal("renew") }),
  z.strictObject({ kind: z.literal("takeover") }),
  z.strictObject({ kind: z.literal("worker_failed"), reason: note }),
]);

export const assignmentSchemas = {
  specialist_assign: z.strictObject({
    ...envelope,
    tool: id,
    objective: note,
    requirements: identifiers.min(1),
    claim: id.optional(),
    checks: notes.optional(),
    constraints: notes.optional(),
    input_refs: notes.optional(),
    deadline_ms: z.int().positive().optional(),
    max_operations: z.int().min(1).max(96).optional(),
    max_runtime_ms: z.int().min(1).max(360_000).optional(),
    pre_action: visibleSnapshot.optional(),
  }),
  specialist_step: z.strictObject({ ...mutating, event }),
  specialist_review: z.strictObject({
    ...mutating,
    result_digest: z.string().regex(/^[a-f0-9]{64}$/u),
    verdict: z.enum(["accept", "incomplete", "blocked", "cancel"]),
    feedback: note.optional(),
    correction_code: z
      .enum([
        "missing_output",
        "missed_check",
        "wrong_operation",
        "invalid_arguments",
        "stale_state",
        "incomplete_evidence",
      ])
      .optional(),
    outstanding: identifiers.optional(),
  }),
  specialist_status: z.strictObject({
    ...envelope,
    after_version: version.optional(),
  }),
  specialist_cancel: z.strictObject({ ...envelope, reason: note }),
} as const;

export type AssignmentDecision = z.output<typeof assignmentDecisionSchema>;
export type AssignmentFinish = z.output<typeof assignmentFinishSchema>;
export type AssignInput = z.output<typeof assignmentSchemas.specialist_assign>;
export type StepInput = z.output<typeof assignmentSchemas.specialist_step>;
export type ReviewInput = z.output<typeof assignmentSchemas.specialist_review>;
export type CancelInput = z.output<typeof assignmentSchemas.specialist_cancel>;
export type StatusInput = z.output<typeof assignmentSchemas.specialist_status>;

export type AssignmentContext = {
  session: string;
  tool: string;
  revision: string;
  release: string;
  local: boolean;
  epoch: number;
  allowed: string[];
  now?: number;
  elapsed_ms?: number;
  localAllowed?: readonly string[];
  capture_expires_at?: number;
  decision?: unknown;
  capture?: boolean;
  seal?(value: unknown): string;
  open?(text: string): unknown;
};
