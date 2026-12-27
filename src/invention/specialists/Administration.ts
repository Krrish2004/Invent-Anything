import { rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { digestCanonicalValue as digest } from "../../domain/canonicalDigest.js";
import type { SpecialistService } from "../../application/invention/SpecialistService.js";
import type { Packet } from "./WorkerPool.js";
import { assertCurrent, modelIdentity } from "./Runtime.js";
import {
  adminSchema,
  checkGrant,
  compatible,
  hex,
  revision,
  type Admin,
} from "./Policy.js";
import type { LearningGepaJob } from "./LearningStore.js";
import type { Registration } from "./Coordinator.js";
import { exportBundle, importBundle } from "./Distribution.js";

const envelope = z.strictObject({
  request: adminSchema,
  approval: hex.optional(),
});
const demo = z.object({ steps: z.array(z.unknown()).min(1) });
type Reflection = {
  job: LearningGepaJob;
  expires: number;
  proposal?: { hash: string; instruction: string };
};
const variant = z.object({ id: z.string(), instructions: z.string() });
export class Administration {
  private readonly reflections = new Map<string, Reflection>();
  constructor(
    readonly service: SpecialistService,
    readonly root: string,
  ) {}
  get adapters() {
    return join(this.root, "adapters");
  }
  async handle(input: unknown): Promise<Packet> {
    const { request, approval } = envelope.parse(input);
    const { owner } = this.service;
    if (request.action === "describe")
      return {
        revision: await revision(
          request.kind,
          request.name,
          request.external_digest,
        ),
      };
    if (request.action === "status") return owner.report(request.id);
    const id =
      request.action === "enroll"
        ? request.grant.id
        : request.action === "connect"
          ? request.session.registration
          : request.id;
    const existing =
      request.action === "enroll" ? null : owner.registration(id);
    const current = existing ? owner.learning.status(id) : null;
    const expected = digest({
      request,
      epoch: existing?.epoch ?? 0,
      head: current?.release ?? null,
      generation: current?.generation ?? 0,
      threshold: current?.threshold ?? null,
      registration: existing?.compat ?? null,
      root: this.root,
    });
    if (!approval)
      return {
        preview: true,
        approval: expected,
        action: request.action,
        id,
        current,
      };
    if (expected !== approval)
      throw new Error("Stale administrative plan. Preview again.");
    if (request.action === "enroll") {
      return this.enroll(request.grant);
    }
    if (!existing) throw new Error("Unknown registration.");
    if (request.action === "revoke") return this.revoke(id, request.assignment);
    await assertCurrent(existing);
    if (owner.registration(id).epoch !== existing.epoch)
      throw new Error("Administrative grant changed.");
    const store = owner.learning;
    switch (request.action) {
      case "connect":
        return owner.connect(request.session, this.root);
      case "threshold":
        store.setThreshold(id, request.value);
        break;
      case "resume":
        store.resume(id);
        break;
      case "rollback": {
        if (!store.isUsable(id, request.release))
          throw new Error("Release unavailable.");
        await this.service.runtime.exclusive(id, 120000, (s) =>
          this.service.runtime.verify(existing, request.release, s),
        );
        if (
          owner.registration(id).epoch !== existing.epoch ||
          store.status(id).generation !== current?.generation
        )
          throw new Error("Stale rollback.");
        store.rollback(id, request.release);
        break;
      }
      case "export":
        return exportBundle(
          owner,
          this.adapters,
          id,
          request.destination,
          request.learned,
        );
      case "import":
        return importBundle(owner, this.adapters, id, request.source);
      default:
        return this.reflect(existing, request);
    }
    return owner.report(id);
  }
  private async enroll(grant: Registration["grant"]) {
    const { owner } = this.service;
    const id = grant.id;
    checkGrant(grant);
    const r = {
      grant: grant,
      compat: compatible(grant),
      zero: "",
      epoch: 1,
    };
    await assertCurrent(r);
    if (
      owner.db.prepare("SELECT 1 FROM specialist_registry WHERE id=?").get(id)
    )
      throw new Error("Registration UUID already used.");
    this.service.runtime.trackStage(r);
    await this.service.runtime.exclusive(id, 300000, async (signal) => {
      const result = await this.service.runtime.port.request(
        "model",
        { op: "init", ...modelIdentity(r) },
        signal,
      );
      const release = hex.parse(result.release);
      await this.service.runtime.verify(r, release, signal);
      await assertCurrent(r);
      signal.throwIfAborted();
      owner.enroll(grant, r.compat, release);
    });
    return owner.report(id);
  }
  private revoke(id: string, assignment?: string) {
    this.service.runtime.abort(id);
    this.reflections.delete(id);
    const { owner, tasks } = this.service;
    return owner.atomic(() => {
      const result = owner.revoke(id, assignment);
      tasks.purge(id, assignment);
      return result;
    });
  }
  private async reflect(
    r: Registration,
    request: Extract<Admin, { action: "gepa" | "compare" | "approve" }>,
  ): Promise<Packet> {
    const { owner, runtime } = this.service;
    const { id } = request;
    const store = owner.learning;
    if (
      !["gepa", "replay", "derived", "disclose"].every((p) =>
        r.grant.permissions.some((v) => v === p),
      )
    )
      throw new Error(
        "Reflection, replay, derivative and disclosure grants required.",
      );
    if (request.action === "gepa") {
      const job = store.nextGepa(id);
      if (!job) return { eligible: false };
      // One observed step per assignment leaves room for three bounded proposals.
      job.examples = job.examples
        .slice(0, 15)
        .map((row) => ({ steps: demo.parse(row).steps.slice(0, 1) }));
      this.reflections.set(id, { job, expires: Date.now() + 300000 });
      return {
        eligible: true,
        job: job.id,
        category: job.category,
        examples: job.examples,
      };
    }
    const state = this.reflections.get(id);
    if (
      !state ||
      state.expires <= Date.now() ||
      state.job.id !== request.job ||
      state.job.expectedGeneration !== store.status(id).generation
    )
      throw new Error("Inactive instruction job.");
    if (request.action === "compare") {
      return this.compare(r, state, request.evaluation);
    }
    if (request.recommendation === null) {
      store.completeGepa(id, request.job);
      this.reflections.delete(id);
      return { installed: false };
    }
    const proposal = state.proposal;
    if (request.recommendation !== proposal?.hash)
      throw new Error("No matching recommendation.");
    runtime.trackStage(r);
    const release = await runtime.exclusive(id, 120000, async (signal) => {
      const reply = await runtime.port.request(
        "model",
        {
          op: "instruct",
          ...modelIdentity(r),
          release: state.job.parent,
          instruction: proposal.instruction,
        },
        signal,
      );
      const candidate = hex.parse(reply.release);
      await runtime.verify(r, candidate, signal);
      return candidate;
    });
    checkGrant(r.grant);
    store.completeGepa(id, request.job, release);
    this.reflections.delete(id);
    return { installed: true, release };
  }
  private async compare(r: Registration, state: Reflection, input: unknown) {
    const { owner, runtime } = this.service;
    const { id } = r.grant;
    const store = owner.learning;
    if (state.proposal) throw new Error("Already compared this interval.");
    const evaluation = z
      .strictObject({
        reflection: z.strictObject({
          calls: z.int().min(0).max(2),
          tokens: z.int().min(0).max(8192),
        }),
        candidates: z
          .array(
            z
              .string()
              .trim()
              .min(1)
              .refine((v) => Buffer.byteLength(v) <= 8192),
          )
          .min(1)
          .max(3),
      })
      .parse(input);
    const views = state.job.examples.map(
      (row) =>
        z
          .object({ input: z.record(z.string(), z.unknown()) })
          .parse(demo.parse(row).steps[0]).input,
    );
    const { reply, candidates } = await runtime.exclusive(
      id,
      Math.max(1, state.expires - Date.now()),
      async (signal) => {
        const result = await runtime.port.request(
          "model",
          {
            op: "compare",
            ...modelIdentity(r),
            release: state.job.parent,
            views,
            candidates: evaluation.candidates,
          },
          signal,
        );
        if (result.release !== state.job.parent)
          throw new Error("Comparison release mismatch.");
        const { baseline, candidates } = result;
        const reply = await runtime.port.request(
          "agent",
          {
            op: "gepa",
            demonstrations: state.job.examples,
            reflection: evaluation.reflection,
            baseline,
            candidates,
          },
          signal,
        );
        return { reply, candidates };
      },
    );
    if (this.reflections.get(id) !== state)
      throw new Error("Reflection cancelled.");
    const proposed = z
      .array(variant)
      .parse(candidates)
      .find((c) => c.id === reply.recommendation);
    if (!proposed) {
      store.completeGepa(id, state.job.id);
      this.reflections.delete(id);
      return reply;
    }
    const hash = digest(proposed.instructions);
    state.proposal = { hash, instruction: proposed.instructions };
    return {
      ...reply,
      recommendation: hash,
      instruction: proposed.instructions,
    };
  }
  maintain() {
    const { owner, tasks } = this.service;
    const now = Date.now();
    for (const [id, state] of this.reflections)
      if (state.expires <= now) this.reflections.delete(id);
    for (const id of owner.registrations()) {
      const r = owner.registration(id);
      if (r.grant.expires_at <= now) {
        this.revoke(id);
        continue;
      }
      const pins = tasks.activePins(id);
      const old = owner.learning.discardable(id, pins);
      if (old.length)
        owner.atomic(() => {
          owner.learning.markDiscarded(id, old, pins);
          for (const rel of old)
            owner.db
              .prepare("INSERT OR IGNORE INTO specialist_cleanup VALUES(?,?)")
              .run(id, rel);
        });
    }
    owner.expire();
    tasks.expire(now);
    for (const row of owner.db
      .prepare("SELECT * FROM specialist_cleanup")
      .all()) {
      const id = z.uuid().parse(row.tool),
        release = hex.parse(row.release);
      try {
        rmSync(join(this.adapters, id, release), {
          recursive: true,
          force: true,
        });
        owner.db
          .prepare("DELETE FROM specialist_cleanup WHERE tool=? AND release=?")
          .run(id, release);
      } catch {
        owner.metric(id, "cleanup_failed");
      }
    }
  }
}
