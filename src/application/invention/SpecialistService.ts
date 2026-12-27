import { checkArguments } from "../../invention/specialists/Policy.js";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { AssignmentStore } from "./specialists/AssignmentStore.js";
import {
  assignmentSchemas,
  type AssignmentContext,
} from "./specialists/AssignmentContracts.js";
import { Coordinator } from "../../invention/specialists/Coordinator.js";
import { Runtime, assertCurrent } from "../../invention/specialists/Runtime.js";
import type {
  WorkerPort,
  Packet,
} from "../../invention/specialists/WorkerPool.js";
import type { LearningPayloadCodec } from "../../invention/specialists/LearningStore.js";
import { allowsIaTool } from "../../config/iaMcpCatalog.js";
import { resolveIaToolFamilies } from "../../config/iaMcpDiscoverySettings.js";

type Auth = ReturnType<Coordinator["authenticate"]>;
const record = z.record(z.string(), z.unknown());
const emptySignal = new AbortController().signal;
// Python's JSON transport emits Unicode escapes, including both halves of a surrogate pair.
const encodedSize = (value: unknown) =>
  JSON.stringify(value).replace(/[\x7f-\uffff]/g, "xxxxxx").length;
const days90 = 90 * 86400000;
function inputFor(name: string, input: unknown) {
  if (!Object.hasOwn(assignmentSchemas, name))
    throw new Error("Unknown specialist operation.");
  return assignmentSchemas[name as keyof typeof assignmentSchemas].parse(input);
}

/** Only the local coordinator creates this service. A client never supplies a controller or an adapter. */
export class SpecialistService {
  readonly owner: Coordinator;
  readonly tasks: AssignmentStore;
  readonly runtime: Runtime;
  constructor(db: DatabaseSync, codec: LearningPayloadCodec, port: WorkerPort) {
    this.owner = new Coordinator(db, codec);
    this.tasks = new AssignmentStore(db);
    this.runtime = new Runtime(this.owner, port);
  }
  private authorize(
    secret: string,
    input: ReturnType<typeof inputFor>,
    families?: string,
  ) {
    const auth = this.owner.authenticate(secret);
    const { session, grant } = auth;
    if (
      input.workspace !== session.workspace ||
      ("tool" in input && input.tool !== grant.id)
    )
      throw new Error("Wrong assignment scope.");
    const current = this.tasks.get(input.assignment_id);
    if (
      current &&
      (current.session !== auth.binding || current.tool !== grant.id)
    )
      throw new Error("Wrong originating session.");
    if (
      grant.kind !== "external" &&
      (!allowsIaTool(resolveIaToolFamilies(families), grant.name) ||
        !allowsIaTool(
          resolveIaToolFamilies(process.env.IA_MCP_TOOL_FAMILIES),
          grant.name,
        ))
    )
      throw new Error("Tool family excluded.");
    return auth;
  }
  private context(auth: Auth, id: string): AssignmentContext {
    const { grant } = auth;
    const head = this.owner.learning.status(grant.id);
    const existing = this.tasks.get(id);
    const local =
      (existing !== undefined || head.eligible) &&
      grant.permissions.includes("local_execution") &&
      this.runtime.foregroundAvailable;
    return {
      session: auth.binding,
      tool: grant.id,
      revision: grant.revision,
      release: existing?.release ?? head.release,
      local,
      localAllowed: grant.effect === "opaque" ? [] : grant.operations,
      epoch: auth.epoch,
      capture_expires_at: grant.expires_at,
      allowed: grant.operations,
      capture: grant.permissions.includes("capture"),
      ...this.owner.codec,
    };
  }
  private complete(auth: Auth, id: string) {
    const { grant } = auth;
    const first = this.owner.db
      .prepare("INSERT OR IGNORE INTO specialist_completed VALUES(?,?,0,?)")
      .run(id, grant.id, Date.now());
    if (!first.changes) return;
    this.owner.metric(grant.id, "completed");
    if (!grant.permissions.includes("capture")) return;
    try {
      const demo = this.tasks.training(id, this.owner.codec.open);
      if (!demo) return;
      // Leave room for 20 demonstrations plus framing and per-step JSON overhead.
      if (
        encodedSize(demo) > 768 * 1024 ||
        demo.steps.some((step) => {
          const { images: _, ...text } = (
            step as { input: Record<string, unknown> }
          ).input;
          return encodedSize(text) > 64000 || encodedSize(step.target) > 16000;
        })
      ) {
        this.owner.metric(grant.id, "capture_oversize");
        return;
      }
      const now = Date.now();
      this.owner.learning.record(grant.id, id, demo, now, {
        expiresAt: Math.min(now + days90, grant.expires_at),
      });
      this.owner.db
        .prepare("UPDATE specialist_completed SET recorded=1 WHERE id=?")
        .run(id);
    } catch {
      this.owner.metric(grant.id, "capture_excluded");
    }
  }
  private async predict(
    auth: Auth,
    id: string,
    ctx: AssignmentContext,
    signal: AbortSignal,
  ) {
    const { grant } = auth;
    const started = performance.now();
    if (this.owner.learning.isUsable(grant.id, ctx.release)) {
      try {
        const initial = this.tasks.get(id);
        const decision = await this.runtime.decision(
          auth,
          {
            release: ctx.release,
            id,
            read: () => {
              const current = this.tasks.get(id);
              if (
                !current ||
                current.state !== "local_ready" ||
                current.version !== initial?.version ||
                current.epoch !== initial.epoch ||
                Date.now() >= current.lease_expires
              )
                throw new Error(
                  "Assignment changed while waiting for prediction.",
                );
              return this.tasks.modelView(id, ctx.open);
            },
          },
          signal,
        );
        if (decision.kind === "action")
          checkArguments(grant, decision.arguments, auth.session.workspace);
        ctx.decision = decision;
      } catch {
        signal.throwIfAborted();
        this.owner.metric(grant.id, "local_unavailable");
      }
    }
    ctx.elapsed_ms = Math.ceil(performance.now() - started);
  }
  async handle(
    secret: string,
    name: string,
    raw: unknown,
    signal = emptySignal,
    families?: string,
  ): Promise<Packet> {
    const input = inputFor(name, raw);
    signal.throwIfAborted();
    const id = input.assignment_id;
    const auth = this.authorize(secret, input, families);
    const { grant } = auth;
    const cancel = name === "specialist_cancel";
    if (!cancel) await assertCurrent(auth);
    const ctx = this.context(auth, id);
    const before = this.tasks.get(id);
    const prior = this.tasks.replay(name, input, ctx);
    if (prior)
      return {
        ...prior,
        tool: grant.id,
        canonical_operation: grant.name,
        tool_kind: grant.kind,
        learning: this.owner.learning.status(grant.id),
      };
    const event = "event" in input ? input.event : undefined;
    const visible =
      event?.kind === "pre_decision"
        ? event.view
        : "pre_action" in input
          ? input.pre_action
          : undefined;
    if (visible && "images" in visible && !grant.permissions.includes("images"))
      throw new Error("Images require a separate grant.");
    if (event?.kind === "action" && event.decision.kind === "action")
      checkArguments(grant, event.decision.arguments, input.workspace);
    const freshStep =
      "expected_version" in input &&
      before?.version === input.expected_version &&
      input.epoch === before.epoch;
    if (
      event?.kind === "advance" &&
      before?.state === "local_ready" &&
      freshStep
    ) {
      await this.predict(auth, id, ctx, signal);
    }
    signal.throwIfAborted();
    const checked = this.authorize(secret, input, families);
    if (checked.epoch !== auth.epoch)
      throw new Error("Permission changed during assignment.");
    if (ctx.decision && !this.owner.learning.isUsable(grant.id, ctx.release))
      delete ctx.decision;
    const response = this.owner.atomic(() => {
      const result = this.tasks.handle(name, input, ctx);
      if (result.state === "completed" && name === "specialist_review")
        this.complete(auth, id);
      if (name === "specialist_assign" && !before)
        this.owner.metric(
          grant.id,
          ctx.local ? "local_started" : "teacher_started",
        );
      if (freshStep && result.state === "takeover_required")
        this.owner.metric(grant.id, "takeover");
      if (
        freshStep &&
        name === "specialist_review" &&
        result.state === "local_ready"
      )
        this.owner.metric(grant.id, "correction");
      return result;
    });
    if (response.state === "cancelled") this.runtime.abort(grant.id, id);
    if (
      response.state === "teacher_action_required" &&
      ((name === "specialist_assign" && !before) ||
        (freshStep && event?.kind === "pre_decision"))
    ) {
      this.runtime.shadow(auth, ctx.release, id, () =>
        this.tasks.modelView(id, ctx.open),
      );
    }
    return record.parse({
      ...response,
      tool: grant.id,
      canonical_operation: grant.name,
      tool_kind: grant.kind,
      learning: this.owner.learning.status(grant.id),
    });
  }
  close() {
    this.runtime.close();
  }
}
