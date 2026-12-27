import { projectModelView } from "./AssignmentModelView.js";
import type { AssignmentPersistence } from "./AssignmentPersistence.js";
import {
  assignmentDecisionSchema,
  type AssignmentContext,
  type AssignmentDecision,
  type AssignmentFinish,
  type StepInput,
} from "./AssignmentContracts.js";
import {
  ATTEMPT_MS,
  ATTEMPT_OPERATIONS,
  beginLease,
  digest,
  fence,
  terminal,
  transition,
  type AssignmentActor,
  type AssignmentRecord,
  type EffectRecord,
} from "./AssignmentRecords.js";

type Event = StepInput["event"];
type Receipt = Extract<Event, { kind: "observation" | "reconcile" }>;
type DecisionEvent = Extract<Event, { kind: "advance" | "action" }>;
type StepResult = {
  actor: AssignmentActor;
  event: string;
  pair?: string | null;
  response?: Record<string, unknown>;
};

const fail = (message: string): never => {
  throw new Error(message);
};
const waiting = (row: AssignmentRecord): boolean =>
  ["blocked", "takeover_required", "review_required"].includes(row.state);

const ready = (row: AssignmentRecord): void =>
  transition(
    row,
    row.controller === "local" ? "local_ready" : "teacher_action_required",
  );

const allowed = (
  row: AssignmentRecord,
  ctx: AssignmentContext,
  operation: string,
): void => {
  if (!row.authority.includes(operation) || !ctx.allowed.includes(operation))
    fail("The specialist operation is outside the pinned and current grants.");
};

const capturePair = (
  row: AssignmentRecord,
  ctx: AssignmentContext,
  target: AssignmentDecision,
): string | null => {
  if (
    !row.capture ||
    !ctx.capture ||
    !ctx.seal ||
    !ctx.open ||
    row.teacher_view === null
  )
    return null;
  const input = projectModelView(row, ctx.open);
  row.teacher_view = null;
  return ctx.seal({ input, target });
};

const finish = (row: AssignmentRecord, result: AssignmentFinish): void => {
  if (result.outstanding.some((id) => !row.requirements.includes(id)))
    fail("The result contains unknown requirement IDs.");
  row.result = result;
  row.result_digest = digest(result);
  row.outstanding = result.outstanding;
  transition(row, "review_required");
};

const mergeResources = (effect: EffectRecord, source: Receipt): void => {
  const resources = new Map(
    (effect.resources ?? []).map((receipt) => [receipt.resource, receipt]),
  );
  const seen = new Set<string>();
  for (const receipt of source.resource_receipts ?? []) {
    if (seen.has(receipt.resource))
      fail("A resource receipt must be unique in an observation.");
    seen.add(receipt.resource);
    if (
      resources.get(receipt.resource)?.outcome === "committed" &&
      receipt.outcome !== "committed"
    )
      fail(
        "A committed resource receipt cannot be superseded by an unresolved or absent outcome.",
      );
    resources.set(receipt.resource, receipt);
  }
  const retained = [...resources.values()];
  const terminal =
    source.outcome === "committed" || source.outcome === "confirmed_absent";
  if (
    terminal &&
    retained.some(
      ({ outcome }) => outcome === "partial" || outcome === "uncertain",
    )
  )
    fail("Resolve every known resource before closing this effect.");
  if (
    source.outcome === "confirmed_absent" &&
    retained.some(({ outcome }) => outcome === "committed")
  )
    fail("An effect with a committed resource cannot be marked absent.");
  effect.resources = retained;
};

export class AssignmentSteps {
  constructor(private readonly store: AssignmentPersistence) {}

  apply(
    row: AssignmentRecord,
    input: StepInput,
    ctx: AssignmentContext,
    now: number,
  ): StepResult {
    const { event } = input;
    if (event.kind === "reconcile") return this.receipt(row, event, ctx, now);
    if (terminal(row)) return fail("The assignment is closed.");
    if (event.kind === "takeover") return this.takeover(row, now);
    if (now >= row.deadline) {
      fence(row);
      transition(row, "blocked", "parent_deadline_exhausted");
      return { actor: "host", event: "deadline" };
    }
    if (row.lease_expires === 0 || now >= row.lease_expires)
      return this.expire(row);
    if (waiting(row))
      return fail(
        "The assignment is waiting for reconciliation, takeover or review.",
      );

    switch (event.kind) {
      case "advance":
      case "action":
        return this.decision(
          row,
          { requestId: input.request_id, event },
          ctx,
          now,
        );
      case "pre_decision":
        return this.observeTeacher(row, event.view, ctx);
      case "dispatch":
        return this.dispatch(row, event.effect_id, ctx, now);
      case "observation":
        return this.receipt(row, event, ctx, now);
      case "renew":
        beginLease(row, now, true);
        return { actor: "host", event: "renew" };
      case "worker_failed":
        if (row.controller !== "local")
          return fail("Only a local assignment has a specialist worker.");
        return this.handoff(row, "worker_failed");
    }
  }

  private observeTeacher(
    row: AssignmentRecord,
    view: Extract<Event, { kind: "pre_decision" }>["view"],
    ctx: AssignmentContext,
  ): StepResult {
    if (row.state !== "teacher_action_required")
      return fail("Only the active frontier can supply a pre-decision view.");
    row.last_view = ctx.seal?.(view) ?? null;
    row.teacher_view = row.capture && ctx.capture ? row.last_view : null;
    return { actor: "teacher", event: "pre_decision" };
  }

  private expire(row: AssignmentRecord): StepResult {
    if (waiting(row))
      return fail(
        "The assignment is waiting for reconciliation, takeover or review.",
      );
    fence(row);
    transition(row, "blocked", "lease_expired");
    return { actor: "host", event: "lease_expired" };
  }

  private handoff(row: AssignmentRecord, reason: string): StepResult {
    fence(row);
    if (row.pending !== null) transition(row, "blocked", reason);
    else {
      transition(row, "takeover_required", reason);
      this.store.takeover(row, false);
    }
    return { actor: "host", event: reason };
  }

  private takeover(row: AssignmentRecord, now: number): StepResult {
    const canResume =
      row.state === "takeover_required" ||
      (row.state === "blocked" &&
        ["lease_expired", "worker_failed"].includes(row.reason ?? ""));
    if (!canResume || row.pending !== null)
      return fail(
        "Resolve outstanding effects and blockers before taking over.",
      );
    if (now >= row.deadline)
      return fail("The assignment deadline has elapsed.");
    row.controller = "teacher";
    row.teacher_view = null;
    beginLease(row, now);
    transition(row, "teacher_action_required");
    this.store.takeover(row, true);
    return { actor: "host", event: "takeover" };
  }

  private decision(
    row: AssignmentRecord,
    { requestId, event }: { requestId: string; event: DecisionEvent },
    ctx: AssignmentContext,
    now: number,
  ): StepResult {
    if (row.pending !== null)
      return fail("Reconcile the active effect before another decision.");
    const local = event.kind === "advance";
    if (local && row.state !== "local_ready")
      return fail("The local controller does not own this turn.");
    if (!local && row.state !== "teacher_action_required")
      return fail("The frontier does not own this turn.");
    if (local && !ctx.local)
      return this.handoff(row, "local_authority_unavailable");
    const actor = local ? "local" : "teacher";
    if (local && !this.accountTime(row, ctx.elapsed_ms ?? 0)) {
      this.exhausted(row);
      return { actor, event: "attempt_exhausted" };
    }
    const candidate = assignmentDecisionSchema.safeParse(
      local ? ctx.decision : event.decision,
    );
    if (!candidate.success) {
      if (local) return this.handoff(row, "worker_failed");
      return fail("The frontier decision is invalid.");
    }
    const decision = candidate.data;
    beginLease(row, now, true);
    if (decision.kind === "finish") {
      const pair = local ? null : capturePair(row, ctx, decision);
      finish(row, decision);
      return { actor, event: "finish", pair };
    }
    if (
      row.used_ops >= row.max_ops ||
      (local && row.attempt_ops >= ATTEMPT_OPERATIONS)
    ) {
      this.exhausted(row);
      return { actor, event: "attempt_exhausted" };
    }
    return this.prepare(row, { requestId, event, decision, actor }, ctx);
  }

  private accountTime(row: AssignmentRecord, elapsed: number): boolean {
    if (!Number.isSafeInteger(elapsed) || elapsed < 0)
      return fail("Invalid specialist runtime measurement.");
    row.used_ms += elapsed;
    row.attempt_ms += elapsed;
    return row.attempt_ms < ATTEMPT_MS && row.used_ms < row.max_ms;
  }

  private exhausted(row: AssignmentRecord): void {
    if (row.used_ops >= row.max_ops || row.used_ms >= row.max_ms) {
      fence(row);
      transition(row, "blocked", "parent_budget_exhausted");
      return;
    }
    finish(row, {
      kind: "finish",
      deliverables: row.result?.deliverables ?? [],
      checks: row.result?.checks ?? [],
      evidence_refs: row.result?.evidence_refs ?? [],
      outstanding: row.outstanding,
    });
    row.reason = "attempt_budget_exhausted";
  }

  private prepare(
    row: AssignmentRecord,
    {
      requestId,
      event,
      decision,
      actor,
    }: {
      requestId: string;
      event: DecisionEvent;
      decision: Extract<AssignmentDecision, { kind: "action" }>;
      actor: "local" | "teacher";
    },
    ctx: AssignmentContext,
  ): StepResult {
    allowed(row, ctx, decision.operation);
    if (actor === "local" && !ctx.localAllowed?.includes(decision.operation))
      return this.handoff(row, "operation_requires_frontier");
    const logicalId = event.logical_action_id ?? requestId;
    const resource = event.resource ?? row.workspace;
    const precondition = event.precondition_digest ?? null;
    const intent = digest({
      operation: decision.operation,
      arguments: decision.arguments,
      resource,
      precondition,
    });
    const prior = this.store.logicalEffect(row.id, logicalId);
    if (prior) {
      if (prior.intent !== intent)
        return fail(
          "The logical action already exists with different inputs or preconditions.",
        );
      if (prior.state === "committed")
        return {
          actor,
          event: "reuse_effect",
          response: { effect_id: prior.id, receipt: prior.receipt },
        };
      if (prior.state !== "confirmed_absent")
        return fail(
          "This effect needs reconciliation before it can be retried.",
        );
    }
    const hasArguments = Object.keys(decision.arguments).length !== 0;
    if (hasArguments && (!ctx.seal || !ctx.open))
      return fail(
        "Protected effect storage is required for operation arguments.",
      );
    const effect: EffectRecord = {
      id: prior?.id ?? digest({ assignment: row.id, logicalId }),
      logical_id: logicalId,
      operation: decision.operation,
      intent,
      argument_digest: digest(decision.arguments),
      arguments_sealed: hasArguments
        ? (ctx.seal?.(decision.arguments) ?? null)
        : null,
      resource,
      precondition_digest: precondition,
      state: "prepared",
      actor,
      epoch: row.epoch,
      receipt: null,
      teacher_pair:
        actor === "teacher" ? capturePair(row, ctx, decision) : null,
    };
    this.store.putEffect(row.id, effect);
    row.pending = effect.id;
    transition(row, "effect_prepared");
    return {
      actor,
      event: "prepare_effect",
      response: { effect_id: effect.id },
    };
  }

  private activeEffect(row: AssignmentRecord, id: string): EffectRecord {
    const effect = this.store.effect(row.id, id);
    if (!effect || row.pending !== id)
      return fail(
        "The effect does not belong to this active assignment action.",
      );
    return effect;
  }

  private dispatch(
    row: AssignmentRecord,
    id: string,
    ctx: AssignmentContext,
    now: number,
  ): StepResult {
    const effect = this.activeEffect(row, id);
    if (
      row.state !== "effect_prepared" ||
      effect.state !== "prepared" ||
      effect.epoch !== row.epoch
    )
      return fail(
        "The effect is already dispatched or the execution fence changed.",
      );
    allowed(row, ctx, effect.operation);
    if (effect.actor === "local") {
      if (!ctx.local || !ctx.localAllowed?.includes(effect.operation))
        return this.handoff(row, "local_authority_unavailable");
      row.attempt_ops += 1;
    }
    row.used_ops += 1;
    const args =
      effect.arguments_sealed === null
        ? {}
        : ctx.open?.(effect.arguments_sealed);
    if (args === undefined || digest(args) !== effect.argument_digest)
      return fail("The persisted effect arguments could not be verified.");
    effect.state = "executing";
    this.store.putEffect(row.id, effect);
    transition(row, "effect_executing");
    beginLease(row, now, true);
    return {
      actor: "host",
      event: "dispatch_effect",
      response: {
        dispatch_authorized: true,
        effect: {
          effect_id: effect.id,
          operation: effect.operation,
          arguments: args,
          resource: effect.resource,
          precondition_digest: effect.precondition_digest,
        },
      },
    };
  }

  private receipt(
    row: AssignmentRecord,
    event: Receipt,
    ctx: AssignmentContext,
    now: number,
  ): StepResult {
    const effect = this.activeEffect(row, event.effect_id);
    if (
      event.kind === "observation" &&
      (effect.state !== "executing" || effect.epoch !== row.epoch)
    )
      return fail(
        "Attach observations only to an executing effect under the current fence.",
      );
    if (
      event.kind === "reconcile" &&
      row.state !== "blocked" &&
      row.state !== "cancelled"
    )
      return fail(
        "Reconciliation requires a blocked or cancelled assignment and a fencing receipt.",
      );
    effect.state = event.outcome;
    effect.receipt = event.receipt;
    mergeResources(effect, event);
    if (event.observations !== undefined && ctx.seal !== undefined)
      row.last_observation = ctx.seal(event.observations);
    this.store.putEffect(row.id, effect);
    const receipt = {
      effect_id: effect.id,
      outcome: effect.state,
      receipt: effect.receipt,
      resource_receipts: effect.resources ?? [],
    };
    row.last_receipt = receipt;
    const resolved =
      effect.state === "committed" || effect.state === "confirmed_absent";
    if (!resolved) {
      if (row.state !== "cancelled") {
        fence(row);
        transition(row, "blocked", "uncertain_effect");
      }
      return {
        actor: "host",
        event: "unresolved_receipt",
        response: { receipt },
      };
    }
    const pair =
      effect.state === "committed" && ctx.capture && row.capture
        ? effect.teacher_pair
        : null;
    effect.teacher_pair = null;
    effect.arguments_sealed = null;
    this.store.putEffect(row.id, effect);
    row.pending = null;
    if (row.state === "cancelled")
      return { actor: "host", event: "cleanup_receipt", response: { receipt } };
    if (event.kind === "reconcile") this.handoff(row, "effects_reconciled");
    else {
      if (effect.actor === "local") this.accountTime(row, ctx.elapsed_ms ?? 0);
      beginLease(row, now, true);
      ready(row);
    }
    return {
      actor: effect.actor,
      event: "record_receipt",
      pair,
      response: { receipt },
    };
  }
}
