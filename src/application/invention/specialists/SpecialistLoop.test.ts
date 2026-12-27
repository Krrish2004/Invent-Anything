import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { createTestTempDirectory } from "../../../../tests/fixtures/temporaryDirectory.js";
import { SpecialistService } from "../SpecialistService.js";
import { Administration } from "../../../invention/specialists/Administration.js";
import { privateCodec } from "../../../invention/specialists/Policy.js";
import type {
  Packet,
  WorkerPort,
} from "../../../invention/specialists/WorkerPool.js";
import {
  createCodexSpecialistConnector,
  type OriginatingHostCallbacks,
} from "./HostConnector.js";

const zero = "1".repeat(64),
  learned = "2".repeat(64);
const op = "fixture.read";
const target = {
  kind: "action" as const,
  operation: op,
  arguments: { index: 1 },
};
const finish = {
  kind: "finish" as const,
  deliverables: ["summary"],
  checks: ["read fixture"],
  outstanding: [],
  evidence_refs: ["receipt"],
};
function fixtureWorker() {
  const predictions: unknown[] = [];
  const training: unknown[][] = [];
  const port: WorkerPort = {
    async request(_, input) {
      switch (input.op) {
        case "init":
          return { release: zero };
        case "predict":
          predictions.push(input.view);
          return { decision: { ...finish, outstanding: ["summary"] } };
        case "examples":
          return {
            examples: (input.demonstrations as { steps: unknown[] }[]).flatMap(
              (d) => d.steps,
            ),
          };
        case "qualify":
          return { eligible: true, release: input.release };
        case "train":
          training.push(input.examples as unknown[]);
          return { release: learned };
        case "verify":
          return { release: input.release };
        case "reap":
          return { removed: 0 };
        default:
          throw new Error("Unexpected worker request");
      }
    },
    close() {},
  };
  return { predictions, training, port };
}
const setup = async () => {
  const workspace = await createTestTempDirectory("ia-loop-");
  const db = new DatabaseSync(":memory:");
  const { predictions, training, port } = fixtureWorker();
  const service = new SpecialistService(
    db,
    privateCodec(randomBytes(32)),
    port,
  );
  onTestFinished(() => {
    service.close();
    db.close();
  });
  const admin = new Administration(service, workspace);
  const apply = async (request: Packet) => {
    const { approval } = await admin.handle({ request });
    return admin.handle({ request, approval });
  };
  const id = randomUUID();
  const grant = {
    id,
    name: op,
    kind: "external",
    revision: "f".repeat(64),
    scope: [workspace],
    operations: [op],
    permissions: [
      "operate",
      "shadow",
      "capture",
      "train",
      "local_execution",
      "derived",
      "replay",
    ],
    data: "declared_fields",
    effect: "read",
    expires_at: Date.now() + 120000,
    threshold: 10,
  };
  await apply({ action: "enroll", grant });
  const session = {
    registration: id,
    conversation: "synthetic-host",
    connector: "codex" as const,
    workspace,
  };
  const connected = await apply({
    action: "connect",
    session: {
      ...session,
      expires_at: grant.expires_at,
      capabilities: {
        bound_session: true,
        teacher_events: true,
        review: true,
        continuation: true,
        takeover: true,
      },
    },
  });
  const { secret } = JSON.parse(
    await readFile(String(connected.session_file), "utf8"),
  ) as { secret: string };
  const calls = new Set<string>();
  let takeovers = 0,
    corrections = 0;
  const host: OriginatingHostCallbacks = {
    currentIdentity: async () => session,
    currentExternalRevision: async () => grant.revision,
    captureView: async () => ({ observations: ["synthetic state"] }),
    decide: async (state) => ({
      decision: calls.has(state.assignment_id) ? finish : target,
    }),
    execute: async (effect, state) => {
      expect(effect.arguments).toEqual(target.arguments);
      expect(calls.has(state.assignment_id)).toBe(false);
      calls.add(state.assignment_id);
      return {
        outcome: "committed",
        receipt: "confirmed",
        observations: ["read"],
      };
    },
    reconcile: async () => null,
    review: async (state) => {
      if (state.controller === "teacher") return { verdict: "accept" };
      corrections++;
      return {
        verdict: "incomplete",
        feedback: "Supply summary",
        correction_code: "missing_output",
        outstanding: ["summary"],
      };
    },
    continueOrigin: async (_, __, goal) => {
      if (goal === "takeover") takeovers++;
      return true;
    },
  };
  const driver = createCodexSpecialistConnector(
    session,
    host,
    (name, input, signal) => service.handle(secret, name, input, signal),
  );
  const run = (n: number) =>
    driver.assign(
      {
        assignment_id: "A" + n,
        objective: "Read synthetic record",
        requirements: ["summary"],
      },
      AbortSignal.timeout(5000),
    );
  return {
    service,
    admin,
    port,
    id,
    run,
    training,
    predictions,
    apply,
    host,
    calls,
    stats: () => ({ takeovers, corrections }),
  };
};

it("connects teacher capture to a full batch and preserves the next recovery through two corrections", async () => {
  const f = await setup();
  for (let i = 0; i < 10; i++) expect((await f.run(i)).state).toBe("completed");
  const { owner, runtime } = f.service;
  expect(owner.learning.status(f.id)).toMatchObject({
    reserved: 10,
    eligible: false,
    trained: 0,
  });
  await runtime.train(owner.registration(f.id));
  expect(f.training).toHaveLength(1);
  expect(f.training[0]).toHaveLength(20);
  expect(f.training[0]?.[0]).toMatchObject({
    target,
    input: { observations: ["synthetic state"] },
  });
  expect(owner.learning.status(f.id)).toMatchObject({
    eligible: true,
    trained: 10,
    release: learned,
  });
  expect(await f.run(10)).toMatchObject({ state: "completed", attempt: 2 });
  expect(f.stats()).toEqual({ takeovers: 1, corrections: 3 });
  expect(f.calls.size).toBe(11);
  expect(owner.learning.status(f.id)).toMatchObject({
    pending: 1,
    trained: 10,
  });
  const stale = await f.admin.handle({
    request: { action: "threshold", id: f.id, value: 30 },
  });
  await f.apply({ action: "rollback", id: f.id, release: zero });
  expect(owner.learning.status(f.id)).toMatchObject({
    eligible: false,
    trained: 0,
  });
  await expect(
    f.admin.handle({
      request: { action: "threshold", id: f.id, value: 30 },
      approval: stale.approval,
    }),
  ).rejects.toThrow("Stale");
});

it("does not install a late training result after revocation", async () => {
  const f = await setup();
  for (let i = 0; i < 10; i++) await f.run(i);
  const original = f.port.request;
  f.port.request = async (worker, packet, signal) => {
    if (packet.op === "train") await f.apply({ action: "revoke", id: f.id });
    return original(worker, packet, signal);
  };
  await f.service.runtime.train(f.service.owner.registration(f.id));
  expect(f.service.owner.learning.status(f.id).trained).toBe(0);
  await expect(f.run(11)).rejects.toThrow(/binding|disabled/);
});

it("rejects an external revision change before disclosing the operation arguments", async () => {
  const f = await setup();
  f.host.currentExternalRevision = async () => "0".repeat(64);
  await expect(f.run(1)).rejects.toThrow("attestation");
  expect(f.calls.size).toBe(0);
});
