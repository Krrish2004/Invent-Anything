import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  assignmentDecisionSchema,
  assignmentSchemas,
  type AssignmentContext,
  type AssignmentDecision,
  type AssignInput,
  type CancelInput,
  type ReviewInput,
  type StepInput,
  type StatusInput,
} from "./AssignmentContracts.js";
import { projectModelView } from "./AssignmentModelView.js";
import { AssignmentPersistence } from "./AssignmentPersistence.js";
import {
  COMPLETED_CAPTURE_MS,
  INCOMPLETE_CAPTURE_MS,
  MAX_ATTEMPT,
  beginLease,
  digest,
  fence,
  assignmentStatus,
  terminal,
  transition,
  type AssignmentRecord,
  type AssignmentActor,
} from "./AssignmentRecords.js";
import { AssignmentSteps } from "./AssignmentSteps.js";

export {
  assignmentSchemas,
  type AssignmentContext,
} from "./AssignmentContracts.js";

type Input = AssignInput | StepInput | ReviewInput | CancelInput | StatusInput;
type Mutation = {
  actor: AssignmentActor;
  event: string;
  pair?: string | null;
  response?: Record<string, unknown>;
};

const refuse = (message: string): never => {
  throw new Error(message);
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class AssignmentStore {
  private readonly store: AssignmentPersistence;
  private readonly steps: AssignmentSteps;
  private opener: AssignmentContext["open"];

  constructor(db: DatabaseSync) {
    this.store = new AssignmentPersistence(db);
    this.steps = new AssignmentSteps(this.store);
  }

  handle(
    name: string,
    input: unknown,
    ctx: AssignmentContext,
  ): Record<string, unknown> {
    if (!Object.hasOwn(assignmentSchemas, name))
      return refuse("Unknown specialist assignment operation.");
    const operation = name as keyof typeof assignmentSchemas;
    const parsed = assignmentSchemas[operation].parse(input);
    const now = ctx.now ?? Date.now();
    if (!Number.isSafeInteger(now) || now < 0)
      return refuse("Invalid coordinator time.");
    if (ctx.open !== undefined) this.opener = ctx.open;
    if (operation === "specialist_status") {
      const row = this.bound(parsed, ctx);
      const after = (parsed as StatusInput).after_version;
      return {
        ...this.status(row, now),
        ...(after === undefined ? {} : this.store.stepsAfter(row.id, after)),
      };
    }
    return this.store.transaction(() =>
      this.mutate(operation, parsed, ctx, now),
    );
  }

  replay(
    name: string,
    input: unknown,
    ctx: AssignmentContext,
  ): Record<string, unknown> | undefined {
    if (name === "specialist_status" || !Object.hasOwn(assignmentSchemas, name))
      return undefined;
    const parsed =
      assignmentSchemas[name as keyof typeof assignmentSchemas].parse(input);
    if (this.store.get(parsed.assignment_id) === undefined) return undefined;
    const row = this.bound(parsed, ctx, name === "specialist_cancel");
    return this.priorReceipt(
      row,
      parsed.request_id,
      digest({ name, input: parsed }),
    );
  }

  get(id: string) {
    const row = this.store.get(id);
    if (row === undefined) return undefined;
    return {
      workspace: row.workspace,
      tool: row.tool,
      release: row.release,
      revision: row.revision,
      session: row.session,
      state: row.state,
      epoch: row.epoch,
      version: row.version,
      lease_expires: row.lease_expires,
      result_digest: row.result_digest,
      grant_epoch: row.grant_epoch,
    };
  }

  modelView(id: string, open = this.opener): Record<string, unknown> {
    const row = this.store.get(id);
    if (row === undefined) return refuse("Unknown specialist assignment.");
    return projectModelView(row, open);
  }

  view(id: string, open = this.opener): Record<string, unknown> {
    const row = this.store.get(id);
    if (row === undefined) return refuse("Unknown specialist assignment.");
    return { ...this.status(row, Date.now()), ...projectModelView(row, open) };
  }

  training(
    id: string,
    open = this.opener,
  ): {
    steps: { input: Record<string, unknown>; target: AssignmentDecision }[];
    corrections: string[];
    operations: string[];
  } | null {
    const row = this.store.get(id);
    if (row?.state !== "completed" || !row.capture || open === undefined)
      return null;
    const pairs = this.store.teacherSteps(id);
    if (pairs.length === 0 || pairs.length > 32) return null;
    const steps = pairs.map(open).map((step) => {
      if (!isRecord(step) || !isRecord(step.input))
        return refuse("Invalid protected teacher pair.");
      return {
        input: step.input,
        target: assignmentDecisionSchema.parse(step.target),
      };
    });
    const operations = [
      ...new Set(
        steps.flatMap(({ target }) =>
          target.kind === "action" ? [target.operation] : [],
        ),
      ),
    ];
    if (operations.length === 0) return null;
    const corrections = row.corrections;
    return { steps, corrections, operations };
  }

  activePins(tool: string): string[] {
    return this.store.activePins(tool);
  }

  purge(tool: string, assignment?: string): void {
    this.store.transaction(() =>
      this.store.purge({
        tool,
        ...(assignment === undefined ? {} : { assignment }),
      }),
    );
  }

  purgeWorkspace(workspace: string): void {
    this.store.transaction(() =>
      this.store.purge({ workspace: resolve(workspace) }),
    );
  }

  expire(now: number): void {
    if (!Number.isSafeInteger(now) || now < 0)
      return refuse("Invalid coordinator time.");
    this.store.transaction(() => this.store.purge({ expiredAt: now }));
  }

  private bound(
    input: Input,
    ctx: AssignmentContext,
    cancel = false,
  ): AssignmentRecord {
    const row = this.store.get(input.assignment_id);
    if (
      !row ||
      row.workspace !== resolve(input.workspace) ||
      row.session !== ctx.session ||
      row.tool !== ctx.tool
    )
      return refuse(
        "The assignment is unavailable to this session, workspace or tool.",
      );
    if (
      !cancel &&
      (row.grant_epoch !== ctx.epoch ||
        row.revision !== ctx.revision ||
        row.release !== ctx.release)
    )
      return refuse(
        "The assignment grant or pinned revisions changed. Review the current authorization.",
      );
    return row;
  }

  private mutate(
    name: Exclude<keyof typeof assignmentSchemas, "specialist_status">,
    input: Input,
    ctx: AssignmentContext,
    now: number,
  ): Record<string, unknown> {
    if (
      !ctx.session ||
      !ctx.tool ||
      !ctx.revision ||
      !ctx.release ||
      !Number.isSafeInteger(ctx.epoch) ||
      ctx.epoch < 0
    )
      return refuse("A verified specialist binding is required.");
    const assigning = name === "specialist_assign";
    const requestHash = digest({ name, input });
    const existing = this.store.get(input.assignment_id);
    if (existing === undefined && assigning)
      return this.assign(input as AssignInput, ctx, now, requestHash);
    const row = this.bound(input, ctx, name === "specialist_cancel");
    const prior = this.priorReceipt(row, input.request_id, requestHash);
    if (prior !== undefined) return prior;
    if (assigning) {
      if (row.intent !== digest(this.intent(input as AssignInput)))
        return refuse(
          "This assignment ID was already used with different intent.",
        );
      return this.record(input, row, { now, requestHash });
    }
    if (name === "specialist_cancel") {
      if (!terminal(row)) {
        fence(row);
        transition(row, "cancelled", "cancelled_by_host");
        row.version += 1;
        this.store.step(row, "host", "cancel", null);
        this.store.takeover(row, true);
      }
      return this.record(input, row, { now, requestHash });
    }
    const event = input as StepInput | ReviewInput;
    if (event.expected_version !== row.version || event.epoch !== row.epoch)
      return {
        ...this.status(row, now),
        error: {
          code: "stale_assignment",
          message:
            "Read current status and resume at the current version and epoch.",
        },
      };
    if (row.capture && now >= row.capture_expires) this.store.clearCapture(row);
    row.version += 1;
    const change =
      name === "specialist_review"
        ? this.review(row, event as ReviewInput, ctx, now)
        : this.steps.apply(row, event as StepInput, ctx, now);
    this.store.step(row, change.actor, change.event, change.pair ?? null);
    return this.record(input, row, { now, requestHash }, change);
  }

  private priorReceipt(
    row: AssignmentRecord,
    requestId: string,
    requestHash: string,
  ): Record<string, unknown> | undefined {
    const prior = this.store.request(row.id, requestId);
    if (prior === undefined) return undefined;
    if (prior.digest !== requestHash)
      return refuse("This request ID was already used with different input.");
    const response: unknown = JSON.parse(prior.response);
    return isRecord(response)
      ? response
      : refuse("The prior receipt is invalid.");
  }

  private intent({ request_id: _request, ...rest }: AssignInput) {
    return { ...rest, workspace: resolve(rest.workspace) };
  }

  private assign(
    input: AssignInput,
    ctx: AssignmentContext,
    now: number,
    requestHash: string,
  ) {
    if (input.tool !== ctx.tool)
      return refuse("Assignment tool differs from the authorized tool.");
    const deadline = input.deadline_ms ?? now + 360_000;
    if (deadline <= now)
      return refuse("Assignment deadline has already elapsed.");
    const capture =
      (ctx.capture_expires_at ?? Number.MAX_SAFE_INTEGER) > now &&
      ctx.capture === true &&
      ctx.seal !== undefined &&
      ctx.open !== undefined;
    const protectedView = {
      objective: input.objective,
      claim: input.claim,
      checks: input.checks,
      constraints: input.constraints,
      input_refs: input.input_refs,
    };
    const initialView =
      input.pre_action === undefined
        ? null
        : (ctx.seal?.(input.pre_action) ?? null);
    const row: AssignmentRecord = {
      id: input.assignment_id,
      session: ctx.session,
      workspace: resolve(input.workspace),
      tool: input.tool,
      release: ctx.release,
      revision: ctx.revision,
      grant_epoch: ctx.epoch,
      authority: [...new Set(ctx.allowed)].sort(),
      intent: digest(this.intent(input)),
      controller: ctx.local ? "local" : "teacher",
      state: ctx.local ? "local_ready" : "teacher_action_required",
      version: 0,
      epoch: 0,
      lease_expires: 0,
      attempt: 0,
      attempt_ops: 0,
      attempt_ms: 0,
      used_ops: 0,
      used_ms: 0,
      max_ops: input.max_operations ?? 96,
      max_ms: input.max_runtime_ms ?? 360_000,
      deadline,
      requirements: input.requirements,
      outstanding: input.requirements,
      result: null,
      result_digest: null,
      pending: null,
      reason: null,
      corrections: [],
      private_view: ctx.seal?.(protectedView) ?? null,
      last_feedback: null,
      last_observation: null,
      teacher_view: capture ? initialView : null,
      last_view: initialView,
      capture,
      capture_expires: Math.min(
        now + INCOMPLETE_CAPTURE_MS,
        ctx.capture_expires_at ?? Number.MAX_SAFE_INTEGER,
      ),
      capture_grant_expires: ctx.capture_expires_at ?? null,
    };
    beginLease(row, now);
    return this.record(input, row, { now, requestHash });
  }

  private review(
    row: AssignmentRecord,
    input: ReviewInput,
    ctx: AssignmentContext,
    now: number,
  ): Mutation {
    if (
      row.state !== "review_required" ||
      row.result_digest !== input.result_digest
    )
      return refuse(
        "The review must target the current returned result digest.",
      );
    const mutation: Mutation = { actor: "host", event: input.verdict };
    switch (input.verdict) {
      case "accept":
        if (row.outstanding.length !== 0)
          return refuse(
            "Acceptance requires all assignment requirements to be addressed.",
          );
        transition(row, "completed");
        row.capture_expires = Math.min(
          now + COMPLETED_CAPTURE_MS,
          row.capture_grant_expires ?? Number.MAX_SAFE_INTEGER,
        );
        return mutation;
      case "cancel":
        fence(row);
        transition(row, "cancelled", "cancelled_by_host");
        return mutation;
      case "blocked":
        fence(row);
        transition(row, "blocked", "host_blocked");
        return mutation;
      case "incomplete":
        this.correct(row, input, ctx, now);
        return mutation;
    }
  }

  private correct(
    row: AssignmentRecord,
    input: ReviewInput,
    ctx: AssignmentContext,
    now: number,
  ): void {
    const outstanding = input.outstanding ?? row.outstanding;
    if (
      !outstanding.length ||
      outstanding.some((requirement) => !row.requirements.includes(requirement))
    )
      return refuse(
        "An incomplete review must identify outstanding assignment requirements.",
      );
    if (
      now >= row.deadline ||
      row.used_ops >= row.max_ops ||
      row.used_ms >= row.max_ms
    ) {
      fence(row);
      transition(row, "blocked", "parent_budget_exhausted");
      return;
    }
    row.outstanding = outstanding;
    if (input.feedback !== undefined)
      row.last_feedback = ctx.seal?.(input.feedback) ?? null;
    if (row.controller === "teacher") {
      beginLease(row, now);
      transition(row, "teacher_action_required");
      return;
    }
    if (row.attempt >= MAX_ATTEMPT || !ctx.local) {
      fence(row);
      transition(row, "takeover_required", "local_corrections_exhausted");
      this.store.takeover(row, false);
      return;
    }
    if (!input.feedback)
      return refuse("A local correction requires targeted feedback.");
    if (row.capture && ctx.capture)
      row.corrections.push(input.correction_code ?? "incomplete_evidence");
    row.attempt += 1;
    row.attempt_ops = 0;
    row.attempt_ms = 0;
    beginLease(row, now);
    transition(row, "local_ready");
  }

  private record(
    input: Input,
    row: AssignmentRecord,
    { now, requestHash }: { now: number; requestHash: string },
    change?: Mutation,
  ): Record<string, unknown> {
    this.store.put(row);
    const response = { ...this.status(row, now), ...change?.response };
    const replay =
      response.dispatch_authorized === true && isRecord(response.effect)
        ? {
            ...response,
            effect: { ...response.effect, arguments: undefined },
            dispatch_authorized: false,
            replayed: true,
          }
        : response;
    this.store.recordRequest(
      row.id,
      input.request_id,
      requestHash,
      JSON.stringify(replay),
    );
    return response;
  }

  private status(row: AssignmentRecord, now: number): Record<string, unknown> {
    const effect =
      row.pending === null ? undefined : this.store.effect(row.id, row.pending);
    return assignmentStatus(row, effect, now);
  }
}
