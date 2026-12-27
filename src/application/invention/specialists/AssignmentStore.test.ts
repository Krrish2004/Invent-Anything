import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { AssignmentStore, type AssignmentContext } from "./AssignmentStore.js";

const workspace = resolve("fixtures", "isolated-assignment");
const finish = (outstanding: string[] = []) => ({
  kind: "finish",
  deliverables: ["checked asset"],
  checks: ["fixture verified"],
  outstanding,
  evidence_refs: ["evidence-1"],
});

function fixture(local = true) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  let store = new AssignmentStore(db);
  let requests = 0;
  let response: Record<string, unknown> = {};
  const key = randomBytes(32);
  const context: AssignmentContext = {
    session: "fixture-host",
    tool: "fixture-tool",
    revision: "fixture-revision",
    release: "fixture-release",
    local,
    epoch: 1,
    allowed: ["format.read"],
    localAllowed: ["format.read"],
    now: 1000,
    capture: true,
    seal(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([
        cipher.update(JSON.stringify(value)),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    open(text) {
      const bytes = Buffer.from(text, "base64");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        key,
        bytes.subarray(0, 12),
      );
      cipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          cipher.update(bytes.subarray(28)),
          cipher.final(),
        ]).toString(),
      );
    },
  };
  const input = (data: Record<string, unknown> = {}) => ({
    assignment_id: "fixture-assignment",
    workspace,
    request_id: `request-${++requests}`,
    ...data,
  });
  const mutate = (
    name: string,
    request: Record<string, unknown>,
    extra: Partial<AssignmentContext> = {},
  ) => (response = store.handle(name, request, { ...context, ...extra }));
  const assign = (extra: Record<string, unknown> = {}) =>
    mutate(
      "specialist_assign",
      input({
        tool: context.tool,
        objective: "Format checked synthetic data.",
        requirements: ["asset"],
        deadline_ms: 200_000,
        ...extra,
      }),
    );
  const forVersion = (data: Record<string, unknown>) =>
    input({
      expected_version: response.version,
      epoch: response.epoch,
      ...data,
    });
  const step = (
    event: Record<string, unknown>,
    extra: Partial<AssignmentContext> = {},
  ) => mutate("specialist_step", forVersion({ event }), extra);
  const review = (verdict: string, extra: Record<string, unknown> = {}) =>
    mutate(
      "specialist_review",
      forVersion({ verdict, result_digest: response.result_digest, ...extra }),
    );
  const get = () => store;
  const restart = () => {
    store = new AssignmentStore(db);
  };
  return {
    assign,
    step,
    input,
    get,
    mutate,
    context,
    forVersion,
    review,
    restart,
    db,
  };
}

it("keeps immutable dedup across store restart and rejects other sessions, grants, and stale mutations", () => {
  const f = fixture();
  const request = f.input({
    tool: f.context.tool,
    objective: "fixture",
    requirements: ["asset"],
  });
  const original = f.mutate("specialist_assign", request);
  f.restart();
  expect(f.get().replay("specialist_assign", request, f.context)).toEqual(
    original,
  );
  expect(() =>
    f
      .get()
      .handle(
        "specialist_assign",
        { ...request, objective: "different" },
        f.context,
      ),
  ).toThrow("request ID");
  expect(() =>
    f.get().handle("specialist_status", f.input(), {
      ...f.context,
      session: "other",
    }),
  ).toThrow("unavailable");
  expect(() =>
    f.get().handle("specialist_status", f.input(), { ...f.context, epoch: 2 }),
  ).toThrow("grant");
  const stale = f.mutate(
    "specialist_step",
    f.forVersion({ event: { kind: "advance" }, expected_version: 99 }),
  );
  expect(stale).toMatchObject({
    state: "local_ready",
    error: { code: "stale_assignment" },
    version: 0,
  });
});

it("persists only two corrections, then returns to the same frontier and records no local sample", () => {
  const f = fixture();
  f.assign();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    expect(
      f.step({ kind: "advance" }, { decision: finish(["asset"]) }),
    ).toMatchObject({ state: "review_required", attempt });
    expect(
      f.review("incomplete", {
        feedback: "Missing fixture asset.",
        correction_code: "missing_output",
      }),
    ).toMatchObject({
      state: attempt < 2 ? "local_ready" : "takeover_required",
    });
  }
  expect(f.get().activePins(f.context.tool)).toEqual([f.context.release]);
  expect(f.get().modelView("fixture-assignment")).toMatchObject({
    feedback: "Missing fixture asset.",
  });
  expect(f.step({ kind: "takeover" })).toMatchObject({
    controller: "teacher",
    state: "teacher_action_required",
  });
  f.step({ kind: "action", decision: finish() });
  expect(f.review("accept")).toMatchObject({ state: "completed" });
  expect(f.get().activePins(f.context.tool)).toEqual([]);
  expect(f.get().training("fixture-assignment")).toBeNull();
});

it("records a single-effect saga and fences stale dispatch and cancellation", () => {
  const f = fixture();
  f.assign();
  const decision = {
    kind: "action",
    operation: "format.read",
    arguments: { input: "fixture" },
  };
  const prepared = f.step(
    { kind: "advance", logical_action_id: "logical-one" },
    { decision },
  );
  const effectId = prepared.effect_id;
  const dispatch = f.forVersion({
    event: { kind: "dispatch", effect_id: effectId },
  });
  expect(f.mutate("specialist_step", dispatch)).toMatchObject({
    dispatch_authorized: true,
    effect: { arguments: decision.arguments },
  });
  f.restart();
  expect(f.get().replay("specialist_step", dispatch, f.context)).toMatchObject({
    dispatch_authorized: false,
    replayed: true,
  });
  expect(
    f.mutate("specialist_cancel", f.input({ reason: "stop fixture" })),
  ).toMatchObject({
    state: "cancelled",
    pending_effect: { state: "executing" },
  });
  expect(
    f.step({
      kind: "reconcile",
      effect_id: effectId,
      fenced: true,
      outcome: "partial",
      receipt: "partially observed",
    }),
  ).toMatchObject({ state: "cancelled", pending_effect: { state: "partial" } });
  expect(
    f.step({
      kind: "reconcile",
      effect_id: effectId,
      fenced: true,
      outcome: "committed",
      receipt: "verified fixture",
    }),
  ).toMatchObject({ state: "cancelled", pending_effect: null });
  expect(() => f.step({ kind: "takeover" })).toThrow("closed");
});

it("falls back on missing inference or a non-local operation without preparing an effect", () => {
  const f = fixture();
  f.assign();
  const advance = f.forVersion({ event: { kind: "advance" } });
  const failed = f.mutate("specialist_step", advance);
  expect(failed).toMatchObject({
    state: "takeover_required",
    pending_effect: null,
  });
  expect(f.get().replay("specialist_step", advance, f.context)).toEqual(failed);
  const unsafe = fixture();
  unsafe.assign();
  expect(
    unsafe.step(
      { kind: "advance" },
      {
        localAllowed: [],
        decision: {
          kind: "action",
          operation: "format.read",
          arguments: {},
        },
      },
    ),
  ).toMatchObject({
    state: "takeover_required",
    reason: "operation_requires_frontier",
    pending_effect: null,
  });
});

it("requires reconciliation after lease expiry and reuses the confirmed-absent effect identity", () => {
  const f = fixture(false);
  f.assign();
  const action = { kind: "action", operation: "format.read", arguments: {} };
  const event = {
    kind: "action",
    decision: action,
    logical_action_id: "stable-effect",
  };
  const effectId = f.step(event).effect_id;
  f.step({ kind: "dispatch", effect_id: effectId });
  expect(f.step({ kind: "renew" }, { now: 31_001 })).toMatchObject({
    state: "blocked",
    reason: "lease_expired",
  });
  expect(
    f.step(
      {
        kind: "reconcile",
        effect_id: effectId,
        fenced: true,
        outcome: "confirmed_absent",
        receipt: "checked absence",
      },
      { now: 31_001 },
    ),
  ).toMatchObject({ state: "takeover_required" });
  f.step({ kind: "takeover" }, { now: 31_001 });
  expect(f.step(event, { now: 31_001 })).toMatchObject({
    state: "effect_prepared",
    effect_id: effectId,
  });
});

it("trains an accepted, observed teacher action and purges eligible capture without deleting status", () => {
  const f = fixture(false);
  f.assign({
    checks: ["required fixture check"],
    pre_action: { observations: ["prior fixture view"] },
  });
  const actionInput = f.get().modelView("fixture-assignment");
  expect(actionInput).toEqual({
    objective: "Format checked synthetic data.",
    observations: ["prior fixture view"],
    required_checks: ["required fixture check"],
    requirements: ["asset"],
    outstanding: ["asset"],
    allowed_operations: ["format.read"],
  });
  const decision = {
    kind: "action",
    operation: "format.read",
    arguments: { input: "fixture" },
  };
  const prepared = f.step({ kind: "action", decision });
  f.step({ kind: "dispatch", effect_id: prepared.effect_id });
  f.step({
    kind: "observation",
    effect_id: prepared.effect_id,
    outcome: "committed",
    receipt: "actual receipt",
    observations: ["actual fixture view"],
  });
  expect(f.get().modelView("fixture-assignment")).toMatchObject({
    objective: "Format checked synthetic data.",
    last_observation: ["actual fixture view"],
  });
  f.step({
    kind: "pre_decision",
    view: {
      checks: ["observed fixture check"],
      observations: ["ready to finish"],
    },
  });
  const finishInput = f.get().modelView("fixture-assignment");
  expect(finishInput).toMatchObject({
    last_observation: ["actual fixture view"],
    outstanding: ["asset"],
    checks: ["observed fixture check"],
  });
  f.step({ kind: "action", decision: finish() });
  expect(f.get().training("fixture-assignment")).toBeNull();
  f.review("accept");
  expect(f.get().training("fixture-assignment")).toMatchObject({
    steps: [
      { input: actionInput, target: decision },
      { input: finishInput, target: finish() },
    ],
    operations: ["format.read"],
  });
  expect(
    f
      .get()
      .training("fixture-assignment")
      ?.steps.map(({ input }) => input),
  ).toEqual([actionInput, finishInput]);
  f.get().purge(f.context.tool, "fixture-assignment");
  expect(f.get().training("fixture-assignment")).toBeNull();
  expect(f.get().get("fixture-assignment")).toMatchObject({
    state: "completed",
  });
});

it("admits one bounded image in the observation protocol and projects images only to the execution view", () => {
  const f = fixture(false);
  const image = {
    media_type: "image/png",
    data_base64: Buffer.alloc(512 * 1024).toString("base64"),
  };
  expect(() => f.assign({ pre_action: { images: [image, image] } })).toThrow();
  expect(() =>
    f.assign({
      pre_action: {
        images: [
          {
            ...image,
            data_base64: Buffer.alloc(512 * 1024 + 1).toString("base64"),
          },
        ],
      },
    }),
  ).toThrow();
  expect(() =>
    f.assign({
      pre_action: { images: [{ ...image, media_type: "image/gif" }] },
    }),
  ).toThrow();
  expect(() =>
    f.assign({
      pre_action: { images: [image] },
      input_refs: Array.from({ length: 90 }, () => "x".repeat(4096)),
    }),
  ).toThrow("structured request limit");
  f.assign({ pre_action: { images: [image] } });
  expect(f.get().modelView("fixture-assignment").images).toEqual([image]);
  expect(f.mutate("specialist_status", f.input())).not.toHaveProperty("images");
  const decision = { kind: "action", operation: "format.read", arguments: {} };
  const effect = f.step({ kind: "action", decision }).effect_id;
  f.step({ kind: "dispatch", effect_id: effect });
  f.step({
    kind: "observation",
    effect_id: effect,
    outcome: "committed",
    receipt: "image inspected",
  });
  f.step({ kind: "action", decision: finish() });
  f.review("accept");
  expect(f.get().training("fixture-assignment")?.steps[0]).toMatchObject({
    input: { images: [image] },
    target: decision,
  });
});

it("preserves committed resource receipts and rejects a contradicted absence claim", () => {
  const f = fixture(false);
  f.assign();
  const effect = f.step({
    kind: "action",
    decision: { kind: "action", operation: "format.read", arguments: {} },
  }).effect_id;
  f.step({ kind: "dispatch", effect_id: effect });
  f.step({
    kind: "observation",
    effect_id: effect,
    outcome: "partial",
    receipt: "partial",
    resource_receipts: [
      { resource: "asset-a", outcome: "committed", receipt: "a done" },
      { resource: "asset-b", outcome: "uncertain", receipt: "b pending" },
    ],
  });
  expect(() =>
    f.step({
      kind: "reconcile",
      fenced: true,
      effect_id: effect,
      outcome: "confirmed_absent",
      receipt: "false absence",
      resource_receipts: [
        { resource: "asset-b", outcome: "confirmed_absent", receipt: "absent" },
      ],
    }),
  ).toThrow("committed resource cannot be marked absent");
  expect(
    f.step({
      kind: "reconcile",
      fenced: true,
      effect_id: effect,
      outcome: "committed",
      receipt: "verified",
      resource_receipts: [
        { resource: "asset-b", outcome: "committed", receipt: "b done" },
      ],
    }),
  ).toMatchObject({
    state: "takeover_required",
    receipt: {
      resource_receipts: [
        { resource: "asset-a", receipt: "a done" },
        { resource: "asset-b", receipt: "b done" },
      ],
    },
  });
  expect(
    f.mutate("specialist_status", f.input({ after_version: 1 })).events,
  ).toMatchObject([
    { actor: "host", event: "dispatch_effect" },
    { actor: "host", event: "unresolved_receipt" },
    { actor: "teacher", event: "record_receipt" },
  ]);
});

it("expires unmatched trace capture without erasing pending cleanup or disabling operational observations", () => {
  const f = fixture(false);
  f.assign({ pre_action: { observations: ["initial learning view"] } });
  const effect = f.step({
    kind: "action",
    decision: { kind: "action", operation: "format.read", arguments: {} },
  }).effect_id;
  f.step({ kind: "dispatch", effect_id: effect });
  f.get().expire(1000 + 86_400_000);
  expect(f.get().activePins(f.context.tool)).toEqual([f.context.release]);
  f.step({
    kind: "observation",
    effect_id: effect,
    outcome: "committed",
    receipt: "actual",
    observations: ["operational observation"],
  });
  expect(f.get().modelView("fixture-assignment")).toMatchObject({
    last_observation: ["operational observation"],
  });
  f.step({ kind: "action", decision: finish() });
  f.review("accept");
  expect(f.get().training("fixture-assignment")).toBeNull();
});

it("updates the shadow model view on pre-decision even when capture is off", () => {
  const f = fixture(false);
  f.context.capture = false;
  f.assign({ pre_action: { observations: ["initial snapshot"] } });
  expect(f.get().modelView("fixture-assignment")).toMatchObject({
    observations: ["initial snapshot"],
  });
  f.step({
    kind: "pre_decision",
    view: { observations: ["new shadow snapshot"] },
  });
  expect(f.get().modelView("fixture-assignment")).toMatchObject({
    observations: ["new shadow snapshot"],
  });
  f.step({ kind: "action", decision: finish() });
  f.review("accept");
  expect(f.get().training("fixture-assignment")).toBeNull();
});
