import { createHash } from "node:crypto";
import canonicalize from "canonicalize";
import type { AssignmentFinish } from "./AssignmentContracts.js";

export const LEASE_MS = 30_000;
export const ATTEMPT_OPERATIONS = 32;
export const ATTEMPT_MS = 120_000;
export const MAX_ATTEMPT = 2;
export const INCOMPLETE_CAPTURE_MS = 86_400_000;
export const COMPLETED_CAPTURE_MS = 90 * INCOMPLETE_CAPTURE_MS;

export const digest = (value: unknown): string => {
  const canonical = canonicalize(value);
  if (canonical === undefined || Buffer.byteLength(canonical) > 1024 * 1024)
    throw new Error("Assignment data exceeds the structured request limit.");
  return createHash("sha256").update(canonical).digest("hex");
};

export type AssignmentState =
  | "local_ready"
  | "teacher_action_required"
  | "effect_prepared"
  | "effect_executing"
  | "review_required"
  | "takeover_required"
  | "blocked"
  | "completed"
  | "cancelled";

export type AssignmentActor = "local" | "teacher" | "host";
export type AssignmentRecord = {
  id: string;
  session: string;
  workspace: string;
  tool: string;
  release: string;
  revision: string;
  grant_epoch: number;
  authority: string[];
  intent: string;
  state: AssignmentState;
  controller: "local" | "teacher";
  version: number;
  epoch: number;
  lease_expires: number;
  attempt: number;
  attempt_ops: number;
  attempt_ms: number;
  used_ops: number;
  used_ms: number;
  max_ops: number;
  max_ms: number;
  deadline: number;
  requirements: string[];
  outstanding: string[];
  result: AssignmentFinish | null;
  result_digest: string | null;
  pending: string | null;
  reason: string | null;
  last_feedback: string | null;
  last_observation: string | null;
  last_receipt?: { effect_id: string; outcome: EffectState; receipt: string };
  corrections: string[];
  private_view: string | null;
  teacher_view: string | null;
  last_view: string | null;
  capture: boolean;
  capture_expires: number;
  capture_grant_expires: number | null;
};

export type EffectState =
  | "prepared"
  | "executing"
  | "committed"
  | "confirmed_absent"
  | "partial"
  | "uncertain";
export type EffectRecord = {
  id: string;
  logical_id: string;
  operation: string;
  intent: string;
  argument_digest: string;
  arguments_sealed: string | null;
  resource: string;
  precondition_digest: string | null;
  state: EffectState;
  actor: Exclude<AssignmentActor, "host">;
  epoch: number;
  receipt: string | null;
  teacher_pair: string | null;
  resources?: { resource: string; outcome: EffectState; receipt: string }[];
};

export const terminal = (assignment: AssignmentRecord): boolean =>
  assignment.state === "completed" || assignment.state === "cancelled";

export const transition = (
  row: AssignmentRecord,
  state: AssignmentState,
  reason: string | null = null,
): void => {
  row.state = state;
  row.reason = reason;
};

export const fence = (row: AssignmentRecord): void => {
  row.epoch += 1;
  row.lease_expires = 0;
};

export const beginLease = (
  row: AssignmentRecord,
  now: number,
  renew = false,
): void => {
  if (!renew) row.epoch += 1;
  row.lease_expires = Math.min(row.deadline, now + LEASE_MS);
};

export const nextAction = (row: AssignmentRecord): string => {
  switch (row.state) {
    case "local_ready":
      return "advance";
    case "teacher_action_required":
      return "teacher_action";
    case "effect_prepared":
      return "dispatch_effect";
    case "effect_executing":
      return "attach_observation";
    case "review_required":
      return "review_result";
    case "takeover_required":
      return "resume_originating_session";
    case "blocked":
      return row.pending === null ? "resolve_blocker" : "reconcile_effect";
    case "cancelled":
      return row.pending === null ? "none" : "reconcile_effect";
    case "completed":
      return "resume_parent";
  }
};

export const assignmentStatus = (
  row: AssignmentRecord,
  effect: EffectRecord | undefined,
  now: number,
): Record<string, unknown> => {
  return {
    assignment_id: row.id,
    tool: row.tool,
    workspace: row.workspace,
    state: row.state,
    controller: row.controller,
    release: row.release,
    revision: row.revision,
    version: row.version,
    epoch: row.epoch,
    lease_expires_ms: row.lease_expires,
    lease_expired: row.lease_expires !== 0 && now >= row.lease_expires,
    attempt: row.attempt,
    corrections_remaining:
      row.controller === "local" ? MAX_ATTEMPT - row.attempt : 0,
    budgets: {
      used_operations: row.used_ops,
      remaining_operations: Math.max(0, row.max_ops - row.used_ops),
      used_ms: row.used_ms,
      remaining_ms: Math.max(0, row.max_ms - row.used_ms),
      attempt_operations_remaining: Math.max(
        0,
        ATTEMPT_OPERATIONS - row.attempt_ops,
      ),
      attempt_ms_remaining: Math.max(0, ATTEMPT_MS - row.attempt_ms),
      deadline_ms: row.deadline,
    },
    outstanding: row.outstanding,
    completed_requirements: row.requirements.filter(
      (id) => !row.outstanding.includes(id),
    ),
    result: row.result,
    last_receipt: row.last_receipt ?? null,
    result_digest: row.result_digest,
    reason: row.reason,
    pending_effect:
      effect === undefined
        ? null
        : {
            effect_id: effect.id,
            operation: effect.operation,
            state: effect.state,
          },
    next_action: nextAction(row),
  };
};
