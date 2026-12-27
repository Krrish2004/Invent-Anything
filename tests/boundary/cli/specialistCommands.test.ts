import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import { requestCoordinator } from "../../../src/invention/specialists/Client.js";
import { serve } from "../../../src/invention/specialists/Server.js";
import type {
  Packet,
  WorkerPort,
} from "../../../src/invention/specialists/WorkerPool.js";
import { connectLocalToolsMcp } from "../../fixtures/localToolsMcp.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const execute = promisify(execFile);
const launcher = fileURLToPath(
  new URL("../../../scripts/ia.mjs", import.meta.url),
);
const supported = process.platform === "linux";
const names = [
  "specialist_assign",
  "specialist_step",
  "specialist_review",
  "specialist_status",
  "specialist_cancel",
].sort();
const release = "a".repeat(64);
const operation = "fixture.read";
const finish = {
  kind: "finish",
  deliverables: ["fixture-artifact"],
  checks: ["fixture-check passed"],
  outstanding: [],
  evidence_refs: ["fixture-evidence"],
};
const handshake = {
  bound_session: true,
  teacher_events: true,
  review: true,
  continuation: true,
  takeover: true,
};

const fixture = async () => {
  const root = await createTestTempDirectory("ia-specialist-public-");
  const workspace = join(root, "workspace");
  const wrongWorkspace = join(root, "other workspace");
  await mkdir(workspace);
  await mkdir(wrongWorkspace);
  const predictions: Packet[] = [];
  const port: WorkerPort = {
    async request(worker, packet) {
      if (worker === "model" && packet.op === "init") return { release };
      if (worker === "model" && packet.op === "verify") {
        expect(packet.release).toBe(release);
        return { release };
      }
      if (worker === "agent" && packet.op === "predict") {
        predictions.push(packet);
        return { decision: finish };
      }
      throw new Error("Unexpected specialist fixture worker request.");
    },
    close() {},
  };
  const host = await serve(join(root, "host"), randomBytes(32), port);
  onTestFinished(() => host.close());
  const id = randomUUID();
  const expires_at = Date.now() + 120_000;
  const admin = (request: Packet, approval?: string) =>
    requestCoordinator(
      host.adminFile,
      "admin",
      approval === undefined ? { request } : { request, approval },
      AbortSignal.timeout(10_000),
    );
  const approve = async (request: Packet) => {
    const preview = await admin(request);
    expect(preview).toMatchObject({
      preview: true,
      approval: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    return admin(request, String(preview.approval));
  };
  await approve({
    action: "enroll",
    grant: {
      id,
      name: operation,
      kind: "external",
      scope: [workspace],
      revision: "b".repeat(64),
      operations: [operation],
      permissions: ["operate", "capture", "shadow"],
      data: "declared_fields",
      effect: "read",
      expires_at,
    },
  });
  const connect = async (conversation: string) => {
    const approved = await approve({
      action: "connect",
      session: {
        registration: id,
        connector: "codex",
        conversation,
        workspace,
        expires_at,
        capabilities: handshake,
      },
    });
    expect(approved.session_file).toEqual(expect.any(String));
    return String(approved.session_file);
  };
  const session = await connect("fixture conversation");
  const env = {
    HOME: root,
    XDG_CONFIG_HOME: join(root, "config"),
    IA_TOOL_HOME: join(root, "tool registry"),
    IA_LOG_LEVEL: "silent",
  };
  const envFor = (sessionFile = "") => ({
    ...env,
    IA_SPECIALIST_SESSION_FILE: sessionFile,
  });
  let sequence = 0;
  const cli = async (
    command: string,
    request: Packet,
    sessionFile = session,
  ) => {
    const file = join(root, `request-${++sequence}.json`);
    await writeFile(file, JSON.stringify(request), { mode: 0o600 });
    const result = await execute(
      process.execPath,
      [launcher, command, file, "--json"],
      {
        cwd: workspace,
        env: { PATH: process.env.PATH, ...envFor(sessionFile) },
        timeout: 10_000,
      },
    );
    return JSON.parse(result.stdout) as Packet;
  };
  return {
    workspace,
    wrongWorkspace,
    id,
    session,
    envFor,
    admin,
    cli,
    connect,
    predictions,
  };
};

it.runIf(supported)(
  "adds exactly five specialist tools only for an opted-in MCP server and CLI",
  async () => {
    const { envFor, session, cli, workspace } = await fixture();
    const ordinary = await connectLocalToolsMcp(envFor());
    const optedIn = await connectLocalToolsMcp(envFor(session));
    const ordinaryNames = (await ordinary.client.listTools()).tools
      .map(({ name }) => name)
      .sort();
    const optedInNames = (await optedIn.client.listTools()).tools
      .map(({ name }) => name)
      .sort();
    expect(ordinaryNames).toHaveLength(47);
    expect(optedInNames).toHaveLength(52);
    expect(
      optedInNames.filter((name) => !ordinaryNames.includes(name)),
    ).toEqual(names);
    expect(ordinaryNames.every((name) => optedInNames.includes(name))).toBe(
      true,
    );
    await expect(
      cli(
        "specialist-status",
        { workspace, assignment_id: "unavailable", request_id: "status" },
        "",
      ),
    ).rejects.toMatchObject({ code: 1 });
  },
);

it.runIf(supported)(
  "shares scoped assignment, receipt and digest-review state across public adapters",
  async () => {
    const { envFor, session, cli, workspace, id, admin, predictions } =
      await fixture();
    const { call } = await connectLocalToolsMcp(envFor(session));
    const mcp = async (name: string, request: Packet) => {
      const result = await call(name, request);
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      return result.structuredContent as Packet;
    };
    const assignment_id = "fixture-assignment";
    const request = (request_id: string, values: Packet = {}) => ({
      request_id,
      workspace,
      assignment_id,
      ...values,
    });
    const at = (state: Packet, request_id: string, values: Packet) =>
      request(request_id, {
        epoch: state.epoch,
        expected_version: state.version,
        ...values,
      });
    const step = (state: Packet, request_id: string, event: Packet) =>
      at(state, request_id, { event });

    const creation = request("assign", {
      tool: id,
      objective: "Check a synthetic fixture.",
      requirements: ["fixture"],
      pre_action: { observations: ["fixture ready"] },
    });
    const assigned = await cli("specialist-assign", creation);
    expect(assigned).toMatchObject({
      assignment_id,
      state: "teacher_action_required",
      release,
    });
    expect(await mcp("specialist_assign", creation)).toMatchObject({
      version: assigned.version,
      epoch: assigned.epoch,
    });
    expect(predictions).toHaveLength(1);
    expect(predictions[0]?.view).toMatchObject({
      objective: "Check a synthetic fixture.",
      observations: ["fixture ready"],
    });

    const action = {
      kind: "action",
      operation,
      arguments: { input: "synthetic fixture" },
    };
    const prepared = await mcp(
      "specialist_step",
      step(assigned, "prepare", { kind: "action", decision: action }),
    );
    expect(prepared).toMatchObject({
      state: "effect_prepared",
      effect_id: expect.any(String),
    });
    const dispatch = step(prepared, "dispatch", {
      kind: "dispatch",
      effect_id: prepared.effect_id,
    });
    const executing = await cli("specialist-step", dispatch);
    expect(executing).toMatchObject({
      state: "effect_executing",
      dispatch_authorized: true,
      effect: { operation, arguments: action.arguments },
    });
    const repeated = await mcp("specialist_step", dispatch);
    expect(repeated).toMatchObject({
      version: executing.version,
      replayed: true,
      dispatch_authorized: false,
    });
    expect(repeated.effect).not.toHaveProperty("arguments");
    const observed = await mcp(
      "specialist_step",
      step(executing, "observation", {
        kind: "observation",
        effect_id: prepared.effect_id,
        outcome: "committed",
        receipt: "fixture-read-confirmed",
        observations: ["synthetic fixture passed"],
      }),
    );

    const proposed = await cli(
      "specialist-step",
      step(observed, "finish", { kind: "action", decision: finish }),
    );
    expect(proposed).toMatchObject({
      state: "review_required",
      result_digest: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const incorrect = await call(
      "specialist_review",
      at(proposed, "wrong-digest", {
        verdict: "accept",
        result_digest: "c".repeat(64),
      }),
    );
    expect(incorrect.isError).toBe(true);
    expect(JSON.stringify(incorrect)).toContain(
      "current returned result digest",
    );
    expect(
      await cli("specialist-status", request("review-status")),
    ).toMatchObject({
      state: "review_required",
      version: proposed.version,
      result_digest: proposed.result_digest,
    });

    const review = at(proposed, "accept", {
      verdict: "accept",
      result_digest: proposed.result_digest,
    });
    expect(await mcp("specialist_review", review)).toMatchObject({
      state: "completed",
      learning: { pending: 1, queued: 0 },
    });
    expect(await cli("specialist-review", review)).toMatchObject({
      state: "completed",
      learning: { pending: 1, queued: 0 },
    });
    expect(await admin({ action: "status", id })).toMatchObject({
      trained: 0,
      pending: 1,
      queued: 0,
      metrics: expect.arrayContaining([
        expect.objectContaining({ event: "completed", total: 1 }),
      ]),
    });
    const final = await mcp(
      "specialist_status",
      request("final", { after_version: 0 }),
    );
    expect(final).toMatchObject({
      state: "completed",
      next_action: "resume_parent",
      events: expect.any(Array),
    });
    expect(final).not.toHaveProperty("objective");
  },
);

it.runIf(supported)(
  "rejects the wrong workspace or originating session and cancels through the bound session",
  async () => {
    const {
      envFor,
      session,
      cli,
      workspace,
      wrongWorkspace,
      id,
      admin,
      connect,
    } = await fixture();
    const { call } = await connectLocalToolsMcp(envFor(session));
    const assignment_id = "fixture-cancel";
    const request = { workspace, assignment_id, request_id: "assign" };
    expect(
      await cli("specialist-assign", {
        ...request,
        tool: id,
        objective: "Check synthetic input.",
        requirements: ["fixture"],
      }),
    ).toMatchObject({ state: "teacher_action_required" });

    const wrongScope = await call("specialist_status", {
      ...request,
      request_id: "wrong-scope",
      workspace: wrongWorkspace,
    });
    expect(wrongScope.isError).toBe(true);
    expect(JSON.stringify(wrongScope)).toContain("Wrong assignment scope");
    const otherSession = await connect("unrelated fixture conversation");
    await expect(
      cli(
        "specialist-status",
        { ...request, request_id: "wrong-session" },
        otherSession,
      ),
    ).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining("Wrong originating session"),
    });

    const cancel = {
      ...request,
      request_id: "cancel",
      reason: "Cancel fixture.",
    };
    const cancelled = await cli("specialist-cancel", cancel);
    expect(cancelled).toMatchObject({
      state: "cancelled",
      pending_effect: null,
    });
    const replay = await call("specialist_cancel", cancel);
    expect(replay.isError).not.toBe(true);
    expect(replay.structuredContent).toMatchObject({
      version: cancelled.version,
      epoch: cancelled.epoch,
      state: "cancelled",
    });
    expect(await admin({ action: "status", id })).toMatchObject({
      pending: 0,
      queued: 0,
    });
  },
);
