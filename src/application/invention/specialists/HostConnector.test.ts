import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { AssignmentStore } from "./AssignmentStore.js";
import {
  createClaudeCodeSpecialistConnector,
  createCodexSpecialistConnector,
  type HostIdentity,
  type OriginatingHostCallbacks,
  type SpecialistCall,
} from "./HostConnector.js";

const session = {
  conversation: "bound-conversation",
  workspace: process.cwd(),
  registration: "49242dba-5fc4-4eed-930a-28a67bf2547a",
};
const request = {
  assignment_id: "fixture-assignment",
  objective: "Verify the fixture result",
  requirements: ["REQ-1"],
};
const finish = {
  kind: "finish",
  deliverables: ["verified result"],
  checks: ["fixture checked"],
  outstanding: [],
  evidence_refs: ["fixture proof"],
} as const;

const fixture = (
  db: DatabaseSync,
  connectorName: HostIdentity["connector"] = "codex",
) => {
  const store = new AssignmentStore(db);
  const identity: HostIdentity = { ...session, connector: connectorName };
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const takeovers: { goal: string; notice: string }[] = [];
  const call: SpecialistCall = async (name, input, signal) => {
    signal.throwIfAborted();
    calls.push({ name, input });
    return store.handle(name, input, {
      session: identity.conversation,
      tool: identity.registration,
      revision: "revision",
      release: "release",
      local: true,
      allowed: ["read_record"],
      localAllowed: ["read_record"],
      epoch: 1,
      capture: true,
      seal: JSON.stringify,
      open: JSON.parse,
      decision: {
        kind: "action",
        operation: "read_record",
        arguments: { row: 1 },
      },
    });
  };
  const host: OriginatingHostCallbacks = {
    currentIdentity: async () => identity,
    decide: async () => ({
      decision: {
        ...finish,
        deliverables: [...finish.deliverables],
        checks: [...finish.checks],
        outstanding: [],
        evidence_refs: [...finish.evidence_refs],
      },
    }),
    execute: async () => ({ outcome: "committed", receipt: "executed once" }),
    reconcile: async () => null,
    review: async () => ({ verdict: "accept" }),
    continueOrigin: async (selected, _snapshot, goal, notice) => {
      expect(selected).toEqual(identity);
      takeovers.push({ goal, notice });
      return true;
    },
  };
  return { call, calls, host, takeovers, identity };
};

it("reconciles a missing receipt and resumes the same Codex conversation without replaying the effect", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, call, calls, takeovers } = fixture(db);
  const execute = vi.fn<OriginatingHostCallbacks["execute"]>(async (effect) => {
    expect(effect.arguments).toEqual({ row: 1 });
    expect(effect.operation).toBe("read_record");
    throw new Error("transport interrupted after execution");
  });
  const signal = new AbortController().signal;
  const first = createCodexSpecialistConnector(
    session,
    { ...host, execute },
    call,
  );
  const paused = await first.assign(request, signal);
  expect(paused).toMatchObject({
    state: "blocked",
    reason: "uncertain_effect",
  });
  expect(execute).toHaveBeenCalledTimes(1);

  const restored = createCodexSpecialistConnector(
    session,
    {
      ...host,
      execute,
      reconcile: async (effect) => {
        expect(effect.effect_id).toBe(paused.pending_effect?.effect_id);
        return {
          fenced: true,
          outcome: "committed",
          receipt: "checked existing effect",
        };
      },
      captureView: async () => ({
        observations: ["the earlier effect committed"],
      }),
    },
    call,
  );
  const completed = await restored.resume(request.assignment_id, signal);
  expect(completed).toMatchObject({ state: "completed", result: finish });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(
    calls
      .flatMap(({ input }) => input["event"] ?? [])
      .map((event) => (event as { kind: string }).kind),
  ).toEqual([
    "advance",
    "dispatch",
    "observation",
    "reconcile",
    "takeover",
    "pre_decision",
    "action",
  ]);
  expect(takeovers.map(({ goal }) => goal)).toEqual(["takeover", "parent"]);
  const review = calls.find(({ name }) => name === "specialist_review");
  expect(review?.input["result_digest"]).toBe(completed.result_digest);
  await restored.resume(request.assignment_id, signal);
  expect(takeovers[2]).toEqual(takeovers[1]);
});

it("refuses a Claude Code session change before executing a received dispatch", async () => {
  using db = new DatabaseSync(":memory:");
  const { call, host, identity } = fixture(db, "claude-code");
  const execute = vi.fn(host.execute);
  let current = identity;
  const route: SpecialistCall = async (...args) => {
    const reply = await call(...args);
    if (reply["dispatch_authorized"] === true)
      current = { ...current, conversation: "different-claude-conversation" };
    return reply;
  };
  const connector = createClaudeCodeSpecialistConnector(
    session,
    {
      ...host,
      currentIdentity: async () => current,
      execute,
    },
    route,
  );
  await expect(
    connector.assign(request, new AbortController().signal),
  ).rejects.toThrow(/originating specialist conversation/);
  expect(execute).not.toHaveBeenCalled();
});

it("never executes a reply which no longer authorizes the prepared operation", async () => {
  using db = new DatabaseSync(":memory:");
  const { call, host } = fixture(db);
  const execute = vi.fn(host.execute);
  const route: SpecialistCall = async (...args) => {
    const reply = await call(...args);
    return reply["dispatch_authorized"] === true
      ? { ...reply, dispatch_authorized: false, replayed: true }
      : reply;
  };
  const connector = createCodexSpecialistConnector(
    session,
    { ...host, execute },
    route,
  );
  const paused = await connector.assign(request, new AbortController().signal);
  expect(paused.state).toBe("effect_executing");
  expect(execute).not.toHaveBeenCalled();
});

it("renews a live teacher lease and submits the decision using the renewed version", async () => {
  using db = new DatabaseSync(":memory:");
  const { host, call, calls } = fixture(db);
  let releaseDecision: (() => void) | undefined;
  const route: SpecialistCall = async (name, input, signal) => {
    if (name === "specialist_assign") {
      const initial = await call(name, input, signal);
      return { ...initial, state: "takeover_required" };
    }
    const event = input["event"] as { kind?: string } | undefined;
    // Use a synthetic transport turn to switch the assignment to its teacher.
    if (event?.kind === "takeover") {
      const current = await call(
        "specialist_step",
        { ...input, event: { kind: "worker_failed", reason: "fixture" } },
        signal,
      );
      const teacher = await call(
        name,
        {
          ...input,
          request_id: input["request_id"] + "-takeover",
          expected_version: current["version"],
          epoch: current["epoch"],
        },
        signal,
      );
      return { ...teacher, lease_expires_ms: Date.now() + 100 };
    }
    const result = await call(name, input, signal);
    if (event?.kind === "renew") releaseDecision?.();
    return result;
  };
  const connector = createCodexSpecialistConnector(
    session,
    {
      ...host,
      decide: async (...args) => {
        await new Promise<void>((release) => {
          releaseDecision = release;
        });
        return host.decide(...args);
      },
    },
    route,
  );
  await expect(
    connector.assign(request, new AbortController().signal),
  ).resolves.toMatchObject({ state: "completed" });
  const renewal = calls.find(
    ({ input }) =>
      (input["event"] as { kind?: string } | undefined)?.kind === "renew",
  );
  const decision = calls.find(
    ({ input }) =>
      (input["event"] as { kind?: string } | undefined)?.kind === "action",
  );
  expect(decision?.input["expected_version"]).toEqual(
    Number(renewal?.input["expected_version"]) + 1,
  );
});
