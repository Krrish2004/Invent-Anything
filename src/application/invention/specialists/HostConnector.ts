import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { callSpecialist } from "../../../invention/specialists/Client.js";
import {
  assignmentDecisionSchema,
  assignmentFinishSchema,
  assignmentSchemas,
  type AssignInput,
  type AssignmentDecision,
  type ReviewInput,
  type StepInput,
} from "./AssignmentContracts.js";

export type SpecialistCall = (
  name: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>;

export type HostIdentity = {
  connector: "codex" | "claude-code";
  conversation: string;
  workspace: string;
  registration: string;
};

const outcomes = z.enum([
  "committed",
  "confirmed_absent",
  "partial",
  "uncertain",
]);
const pendingEffect = z.object({
  effect_id: z.string().min(1),
  operation: z.string().min(1),
  state: z.enum([
    "prepared",
    "executing",
    "committed",
    "confirmed_absent",
    "partial",
    "uncertain",
  ]),
});
const state = z
  .object({
    assignment_id: z.string(),
    workspace: z.string(),
    version: z.int().nonnegative(),
    epoch: z.int().nonnegative(),
    lease_expires_ms: z.int().nonnegative(),
    lease_expired: z.boolean(),
    state: z.enum([
      "local_ready",
      "teacher_action_required",
      "effect_prepared",
      "effect_executing",
      "review_required",
      "takeover_required",
      "blocked",
      "completed",
      "cancelled",
    ]),
    reason: z.string().nullable(),
    pending_effect: pendingEffect.nullable(),
    result: assignmentFinishSchema.nullable(),
    result_digest: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .nullable(),
  })
  .passthrough();

const dispatch = z.object({
  dispatch_authorized: z.literal(true),
  replayed: z.literal(false).optional(),
  effect: z.object({
    effect_id: z.string(),
    operation: z.string(),
    resource: z.string(),
    precondition_digest: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .nullable(),
    arguments: z.record(z.string(), z.json()),
  }),
});

export type HostSnapshot = z.output<typeof state>;
export type DispatchedEffect = z.output<typeof dispatch>["effect"];
type Event = StepInput["event"];
type Outcome = z.output<typeof outcomes>;
type CaptureView = Extract<Event, { kind: "pre_decision" }>["view"];
type EffectReceipt = Omit<
  Extract<Event, { kind: "observation" }>,
  "kind" | "effect_id"
>;
type Review = Pick<
  ReviewInput,
  "verdict" | "feedback" | "correction_code" | "outstanding"
>;
type ToolAssignment = Omit<
  AssignInput,
  "workspace" | "protocol_version" | "request_id" | "tool"
>;

export interface OriginatingHostCallbacks {
  /** Read the currently authenticated and resumable conversation from the host integration. */
  currentExternalRevision?(
    operation: string,
    signal: AbortSignal,
  ): Promise<string>;
  currentIdentity(signal: AbortSignal): Promise<HostIdentity | null>;
  /** Optional, authorized projection before soliciting the teacher decision. */
  captureView?(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<CaptureView | null>;
  decide(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<{
    decision: AssignmentDecision;
    logical_action_id?: string;
    resource?: string;
    precondition_digest?: string;
  } | null>;
  /** Run only the declared operation, under the returned effect and epoch, using the host's own allowlist. */
  execute(
    effect: DispatchedEffect,
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<EffectReceipt>;
  /** Prove termination or downstream fencing before reporting an observed resource receipt. */
  reconcile(
    effect: z.output<typeof pendingEffect>,
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<(EffectReceipt & { fenced: true }) | null>;
  review(snapshot: HostSnapshot, signal: AbortSignal): Promise<Review | null>;
  /** The host proves it resumed the original conversation before returning true. */
  continueOrigin(
    origin: HostIdentity,
    snapshot: HostSnapshot,
    goal: "takeover" | "parent",
    notificationId: string,
    signal: AbortSignal,
  ): Promise<boolean>;
}

type TurnResult = { snapshot: HostSnapshot; pause?: true };
const resolved = (outcome: Outcome) =>
  outcome === "committed" || outcome === "confirmed_absent";
const requestLimit = 600;

class AssignmentDriver {
  constructor(
    private readonly origin: HostIdentity,
    private readonly host: OriginatingHostCallbacks,
    private readonly call: SpecialistCall,
  ) {}

  async verifyOrigin(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const current = await this.host.currentIdentity(signal);
    signal.throwIfAborted();
    if (
      current === null ||
      current.connector !== this.origin.connector ||
      current.conversation !== this.origin.conversation ||
      current.workspace !== this.origin.workspace ||
      current.registration !== this.origin.registration
    )
      throw new Error(
        "The authorized originating specialist conversation is unavailable.",
      );
  }

  async refresh(id: string, signal: AbortSignal) {
    return this.request("specialist_status", id, {}, signal);
  }

  async start(input: ToolAssignment, signal: AbortSignal) {
    return this.request(
      "specialist_assign",
      input.assignment_id,
      {
        ...input,
        tool: this.origin.registration,
      },
      signal,
    );
  }

  private async request(
    name: keyof typeof assignmentSchemas,
    id: string,
    fields: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<HostSnapshot> {
    await this.verifyOrigin(signal);
    const input = assignmentSchemas[name].parse({
      ...fields,
      assignment_id: id,
      workspace: this.origin.workspace,
      protocol_version: 1,
      request_id: randomUUID(),
    });
    const reply = await this.call(name, input, signal);
    signal.throwIfAborted();
    const snapshot = state.parse(reply);
    if (
      snapshot.assignment_id !== id ||
      snapshot.workspace !== this.origin.workspace ||
      (reply["tool"] !== undefined &&
        reply["tool"] !== this.origin.registration)
    )
      throw new Error(
        "The specialist response does not match its host binding.",
      );
    if (reply["error"] !== undefined)
      throw new Error(
        "Assignment state changed. Resume using the current assignment status.",
      );
    return snapshot;
  }

  private async step(
    snapshot: HostSnapshot,
    event: Event,
    signal: AbortSignal,
  ) {
    const next = await this.request(
      "specialist_step",
      snapshot.assignment_id,
      {
        epoch: snapshot.epoch,
        expected_version: snapshot.version,
        event,
      },
      signal,
    );
    if (next.version <= snapshot.version)
      throw new Error("The specialist step did not advance the assignment.");
    return next;
  }

  private async withLease<T>(
    initial: HostSnapshot,
    signal: AbortSignal,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<{ snapshot: HostSnapshot; value: T }> {
    let current = initial;
    let leaseError: unknown;
    const stop = new AbortController();
    const active = AbortSignal.any([stop.signal, signal]);
    const renew = async () => {
      while (!active.aborted) {
        const remaining = current.lease_expires_ms - Date.now();
        if (remaining <= 0) throw new Error("The specialist lease expired.");
        try {
          await delay(Math.max(1, Math.floor(remaining / 2)), undefined, {
            signal: active,
          });
        } catch (cause) {
          if (active.aborted) return;
          throw cause;
        }
        if (active.aborted) return;
        // A renewal already sent must settle before a receipt or decision uses
        // the updated version. Stopping the timer cannot cancel that mutation.
        current = await this.step(current, { kind: "renew" }, signal);
        if (
          current.epoch !== initial.epoch ||
          current.state !== initial.state ||
          current.lease_expired
        )
          throw new Error(
            "The specialist lease changed during the host operation.",
          );
      }
    };
    const heartbeat = renew().catch((cause: unknown) => {
      leaseError = cause;
      stop.abort(cause);
    });
    let value: T;
    try {
      value = await task(active);
    } finally {
      stop.abort();
      await heartbeat;
    }
    if (leaseError !== undefined) throw leaseError;
    signal.throwIfAborted();
    return { snapshot: current, value };
  }

  private async dispatchEffect(snapshot: HostSnapshot, signal: AbortSignal) {
    const id = snapshot.pending_effect?.effect_id;
    if (id === undefined)
      throw new Error("The prepared effect has no receipt identity.");
    if (snapshot.tool_kind === "external") {
      const current = await this.host.currentExternalRevision?.(
        String(snapshot.canonical_operation),
        signal,
      );
      if (!current || current !== snapshot.revision)
        throw new Error(
          "External operation revision requires fresh host attestation.",
        );
    }
    const executing = await this.step(
      snapshot,
      { kind: "dispatch", effect_id: id },
      signal,
    );
    if (executing.state !== "effect_executing") return executing;
    if (
      executing["dispatch_authorized"] !== true ||
      executing["replayed"] === true
    )
      return executing;
    const authorization = dispatch.parse(executing);
    if (
      executing.epoch !== snapshot.epoch ||
      executing.pending_effect?.effect_id !== id ||
      authorization.effect.effect_id !== id ||
      authorization.effect.operation !== snapshot.pending_effect?.operation
    )
      throw new Error(
        "The dispatch receipt does not match the prepared effect.",
      );
    await this.verifyOrigin(signal);
    if (executing.lease_expired || executing.lease_expires_ms <= Date.now())
      return executing;
    const { snapshot: observed, value: receipt } = await this.withLease(
      executing,
      signal,
      async (active) => {
        try {
          return await this.host.execute(
            authorization.effect,
            structuredClone(executing),
            active,
          );
        } catch {
          // A thrown operation may already have changed its target.
          return {
            outcome: "uncertain" as const,
            receipt: "Host execution ended without an effect receipt.",
          };
        }
      },
    );
    return this.step(
      observed,
      { ...receipt, kind: "observation", effect_id: id },
      signal,
    );
  }

  private async reconcileEffect(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<TurnResult> {
    const effect = snapshot.pending_effect;
    if (effect === null) return { snapshot, pause: true };
    const receipt = await this.host.reconcile(
      { ...effect },
      structuredClone(snapshot),
      signal,
    );
    if (receipt === null || receipt.fenced !== true)
      return { snapshot, pause: true };
    let current = snapshot;
    if (current.state === "effect_executing") {
      // Fence a recovered execution before acknowledging any result. A server
      // whose lease has already expired fences on this step itself.
      if (current.lease_expired) {
        current = await this.step(current, { kind: "renew" }, signal);
      } else {
        current = await this.step(
          current,
          {
            kind: "observation",
            effect_id: effect.effect_id,
            outcome: "uncertain",
            receipt:
              "Execution recovered by the originating host for reconciliation.",
          },
          signal,
        );
      }
    }
    if (
      (current.state !== "blocked" && current.state !== "cancelled") ||
      current.pending_effect?.effect_id !== effect.effect_id
    )
      return { snapshot: current, pause: true };
    const next = await this.step(
      current,
      {
        ...receipt,
        kind: "reconcile",
        effect_id: effect.effect_id,
      },
      signal,
    );
    return resolved(receipt.outcome)
      ? { snapshot: next }
      : { snapshot: next, pause: true };
  }

  private async teacher(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<TurnResult> {
    const view = await this.host.captureView?.(
      structuredClone(snapshot),
      signal,
    );
    const current =
      view == null
        ? snapshot
        : await this.step(snapshot, { kind: "pre_decision", view }, signal);
    if (current.state !== "teacher_action_required")
      return { snapshot: current };
    await this.verifyOrigin(signal);
    if (current.lease_expired || current.lease_expires_ms <= Date.now())
      return { snapshot: await this.step(current, { kind: "renew" }, signal) };
    const { snapshot: decided, value: proposed } = await this.withLease(
      current,
      signal,
      (active) => this.host.decide(structuredClone(current), active),
    );
    if (proposed === null) return { snapshot: decided, pause: true };
    return {
      snapshot: await this.step(
        decided,
        {
          ...proposed,
          kind: "action",
          decision: assignmentDecisionSchema.parse(proposed.decision),
        },
        signal,
      ),
    };
  }

  private async review(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<TurnResult> {
    if (snapshot.result === null || snapshot.result_digest === null)
      throw new Error("The coordinator returned no reviewable result.");
    const verdict = await this.host.review(structuredClone(snapshot), signal);
    if (verdict === null) return { snapshot, pause: true };
    const next = await this.request(
      "specialist_review",
      snapshot.assignment_id,
      {
        ...verdict,
        result_digest: snapshot.result_digest,
        epoch: snapshot.epoch,
        expected_version: snapshot.version,
      },
      signal,
    );
    if (next.version <= snapshot.version)
      throw new Error("The specialist review did not advance the assignment.");
    return { snapshot: next };
  }

  private async continuation(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<TurnResult> {
    const goal = snapshot.state === "completed" ? "parent" : "takeover";
    const notificationId = [
      snapshot.assignment_id,
      goal,
      snapshot.epoch,
      snapshot.version,
    ].join(":");
    const acknowledged = await this.host.continueOrigin(
      { ...this.origin },
      structuredClone(snapshot),
      goal,
      notificationId,
      signal,
    );
    if (!acknowledged) return { snapshot, pause: true };
    await this.verifyOrigin(signal);
    if (goal === "parent") return { snapshot, pause: true };
    return {
      snapshot: await this.step(snapshot, { kind: "takeover" }, signal),
    };
  }

  private async turn(
    snapshot: HostSnapshot,
    signal: AbortSignal,
  ): Promise<TurnResult> {
    await this.verifyOrigin(signal);
    switch (snapshot.state) {
      case "local_ready":
        return {
          snapshot: await this.step(snapshot, { kind: "advance" }, signal),
        };
      case "teacher_action_required":
        return this.teacher(snapshot, signal);
      case "effect_prepared":
        return { snapshot: await this.dispatchEffect(snapshot, signal) };
      case "effect_executing":
        return this.reconcileEffect(snapshot, signal);
      case "review_required":
        return this.review(snapshot, signal);
      case "takeover_required":
      case "completed":
        return this.continuation(snapshot, signal);
      case "blocked":
      case "cancelled":
        if (snapshot.pending_effect !== null)
          return this.reconcileEffect(snapshot, signal);
        if (
          snapshot.state === "blocked" &&
          (snapshot.reason === "lease_expired" ||
            snapshot.reason === "worker_failed")
        )
          return this.continuation(snapshot, signal);
        return { snapshot, pause: true };
    }
  }

  async drive(
    initial: HostSnapshot,
    signal: AbortSignal,
  ): Promise<HostSnapshot> {
    let current = initial;
    for (let index = 0; index < requestLimit; index++) {
      const { snapshot, pause } = await this.turn(current, signal);
      if (pause) return snapshot;
      if (snapshot.version <= current.version)
        throw new Error("The specialist turn did not advance the assignment.");
      current = snapshot;
    }
    throw new Error(
      "Specialist connector step limit reached. Resume from durable status.",
    );
  }
}

const connector = (
  provider: HostIdentity["connector"],
  session: Omit<HostIdentity, "connector">,
  host: OriginatingHostCallbacks,
  call: SpecialistCall,
) => {
  if (
    !session.conversation ||
    !isAbsolute(session.workspace) ||
    !z.uuid().safeParse(session.registration).success
  )
    throw new Error(
      "A canonical workspace and authorized specialist conversation are required.",
    );
  const origin = { ...session, connector: provider };
  const driver = new AssignmentDriver(origin, host, call);
  let running = false;
  const run = async (
    start: () => Promise<HostSnapshot>,
    signal: AbortSignal,
  ) => {
    if (running)
      throw new Error(
        "The originating specialist connector is already driving work.",
      );
    running = true;
    try {
      return await driver.drive(await start(), signal);
    } finally {
      running = false;
    }
  };
  return {
    assign(input: ToolAssignment, signal: AbortSignal) {
      return run(() => driver.start(input, signal), signal);
    },
    resume(assignmentId: string, signal: AbortSignal) {
      return run(() => driver.refresh(assignmentId, signal), signal);
    },
  };
};

type Session = Omit<HostIdentity, "connector">;

export const createCodexSpecialistConnector = (
  session: Session,
  host: OriginatingHostCallbacks,
  call: SpecialistCall = callSpecialist,
) => connector("codex", session, host, call);

export const createClaudeCodeSpecialistConnector = (
  session: Session,
  host: OriginatingHostCallbacks,
  call: SpecialistCall = callSpecialist,
) => connector("claude-code", session, host, call);
