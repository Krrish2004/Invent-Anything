import { isDeepStrictEqual } from "node:util";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { assignmentDecisionSchema } from "../../application/invention/specialists/AssignmentContracts.js";

export type Packet = Record<string, unknown>;
export interface WorkerPort {
  request(
    worker: "agent" | "model",
    packet: Packet,
    signal: AbortSignal,
  ): Promise<Packet>;
  close(): void;
  exited?(): Promise<void>;
}
const envelope = z.object({
  id: z.string(),
  version: z.literal(1),
  ok: z.boolean().optional(),
  result: z.record(z.string(), z.unknown()).optional(),
  request: z.literal("predict").optional(),
  view: z.record(z.string(), z.unknown()).optional(),
});
const limit = 16 * 1024 * 1024;
type Bridge = (view: Packet) => Promise<unknown>;
type Job = {
  id: string;
  resolve: (result: Packet) => void;
  reject: (reason: Error) => void;
  bridge?: Bridge | undefined;
  forwarded: boolean;
  validated?: unknown;
};
const workers = fileURLToPath(
  new URL("../../../specialists/", import.meta.url),
);

/** A single in-flight request per interpreter. Discard partial frames on restart. */
class Pipe {
  child?: ChildProcessWithoutNullStreams | undefined;
  pending?: Job | undefined;
  buffer = "";
  constructor(
    readonly python: string,
    readonly args: string[],
  ) {}
  start() {
    if (this.child) {
      if (this.child.killed)
        throw new Error("Worker termination still pending.");
      return this.child;
    }
    const child = spawn(this.python, ["-I", "-u", ...this.args], {
      cwd: workers,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        HF_HUB_OFFLINE: "1",
        TRANSFORMERS_OFFLINE: "1",
        USE_HUB_KERNELS: "0",
        HF_HUB_DISABLE_TELEMETRY: "1",
        TOKENIZERS_PARALLELISM: "false",
        OTEL_SDK_DISABLED: "true",
        DSPY_DISABLE_CACHE: "true",
        DO_NOT_TRACK: "1",
      },
      stdio: "pipe",
    });
    this.child = child;
    child.stderr.resume();
    child.stdin.on("error", () => {
      if (this.child === child) this.stop();
    });
    child.on("error", () => {
      if (this.child === child) this.stop();
    });
    child.once("close", () => {
      if (this.child === child) {
        this.child = undefined;
        this.stop();
      }
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      if (this.child !== child) return;
      this.buffer += data;
      if (Buffer.byteLength(this.buffer) > limit) {
        this.stop();
        return;
      }
      const index = this.buffer.indexOf("\n");
      if (index < 0) return;
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      if (this.buffer.length) {
        this.stop();
        return;
      }
      void this.receive(line).catch(() => {
        if (this.child === child) this.stop();
      });
    });
    return child;
  }
  async receive(line: string) {
    const message = envelope.parse(JSON.parse(line));
    const job = this.pending;
    if (!job || job.id !== message.id)
      throw new Error("Unexpected worker frame");
    if (message.request) {
      if (!job.bridge || job.forwarded || !message.view)
        throw new Error("Unexpected inference request");
      job.forwarded = true;
      const decision = await job.bridge(message.view);
      if (job === this.pending) {
        this.child!.stdin.write(
          JSON.stringify({ id: job.id, version: 1, decision }) + "\n",
        );
        job.validated = decision;
      }
      return;
    }
    this.pending = undefined;
    if (
      message.ok &&
      message.result &&
      (!job.bridge ||
        (job.validated !== undefined &&
          isDeepStrictEqual(job.validated, message.result.decision)))
    )
      job.resolve(message.result);
    else
      job.reject(
        new Error(
          "Worker rejected the operation. Verify the environment, model and inputs.",
        ),
      );
  }
  async call(packet: Packet, signal: AbortSignal, bridge?: Bridge) {
    signal.throwIfAborted();
    if (this.pending) throw new Error("Worker busy");
    const id = randomUUID();
    const line = JSON.stringify({ ...packet, version: 1, id }) + "\n";
    if (Buffer.byteLength(line) > limit)
      throw new Error("Worker request exceeds 16 MiB.");
    const child = this.start();
    const abort = () => this.stop();
    signal.addEventListener("abort", abort, { once: true });
    try {
      return await new Promise<Packet>((resolve, reject) => {
        this.pending = { id, resolve, reject, bridge, forwarded: false };
        child.stdin.write(line);
      });
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }
  async exited() {
    const child = this.child;
    if (child)
      await new Promise<void>((resolve) =>
        child.once("close", () => resolve()),
      );
  }
  stop() {
    this.pending?.reject(
      new Error("Specialist worker disconnected or interrupted."),
    );
    this.pending = undefined;
    this.buffer = "";
    if (this.child && !this.child.killed) this.child.kill("SIGKILL");
  }
}

export class WorkerPool implements WorkerPort {
  private readonly agent: Pipe;
  private readonly model: Pipe;
  constructor(
    config: { agent_python: string; model_python: string; base: string },
    root: string,
  ) {
    this.agent = new Pipe(config.agent_python, [
      join(workers, "agent/worker.py"),
    ]);
    this.model = new Pipe(config.model_python, [
      join(workers, "model/worker.py"),
      "--base",
      config.base,
      "--root",
      root,
    ]);
  }
  async request(
    worker: "agent" | "model",
    packet: Packet,
    signal: AbortSignal,
  ) {
    if (worker === "model") return this.model.call(packet, signal);
    if (packet.op !== "predict") return this.agent.call(packet, signal);
    const { tool, compat, release, view } = packet;
    return this.agent.call({ op: "predict", view }, signal, async (input) => {
      if (!isDeepStrictEqual(input, view))
        throw new Error("Worker altered the requested observation.");
      const reply = await this.model.call(
        { op: "predict", tool, compat, release, view: input },
        signal,
      );
      if (reply.release !== release)
        throw new Error("Model returned a different adapter.");
      return assignmentDecisionSchema.parse(reply.decision);
    });
  }
  async exited() {
    await Promise.all([this.agent.exited(), this.model.exited()]);
  }
  close() {
    this.agent.stop();
    this.model.stop();
  }
}
