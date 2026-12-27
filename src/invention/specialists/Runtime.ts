import { ShadowQueue, type Snapshot } from "./ShadowQueue.js";
import type { Packet, WorkerPort } from "./WorkerPool.js";
import { checkGrant, compatible, hex, revision } from "./Policy.js";
import type { Coordinator, Registration } from "./Coordinator.js";
import { assignmentDecisionSchema } from "../../application/invention/specialists/AssignmentContracts.js";

export const modelIdentity = (r: Registration) => ({
  tool: r.grant.id,
  compat: r.compat,
});
export async function assertCurrent(r: Registration) {
  checkGrant(r.grant);
  if (
    compatible(r.grant) !== r.compat ||
    (await revision(r.grant.kind, r.grant.name, r.grant.revision)) !==
      r.grant.revision
  )
    throw new Error(
      "Incompatible tool or workspace. Re-enroll against the current revision.",
    );
}
type Job = {
  controller: AbortController;
  tool: string;
  task?: string | undefined;
};
type BoundRegistration = Registration & { session: { expires_at: number } };

export class Runtime {
  private current: Job | undefined;
  private waiting: Job | undefined;
  private checkingTraining = false;
  private trainingDeferredUntil: number | undefined;
  private readonly shadows = new ShadowQueue((tool, event) =>
    this.shadowMetric(tool, event),
  );
  private activeShadow: Promise<void> | undefined;
  private scheduled = false;
  private last = 0;
  private closed = false;
  constructor(
    readonly owner: Coordinator,
    readonly port: WorkerPort,
  ) {}
  get busy() {
    return !!this.current || !!this.waiting;
  }
  get foregroundAvailable() {
    return !this.closed && !this.waiting && (!this.busy || !!this.activeShadow);
  }
  abort(tool: string, task?: string) {
    this.shadows.discard(tool, task);
    for (const job of [this.current, this.waiting]) {
      if (job?.tool === tool && (!task || job.task === task))
        job.controller.abort();
    }
  }
  close() {
    this.closed = true;
    this.shadows.discard();
    this.waiting?.controller.abort();
    this.current?.controller.abort();
    this.port.close();
  }
  async exclusive<T>(
    tool: string,
    ms: number,
    work: (signal: AbortSignal) => Promise<T>,
    { task, background = false }: { task?: string; background?: boolean } = {},
  ) {
    if (this.closed || this.busy)
      throw new Error("Specialist runtime unavailable or busy.");
    const controller = new AbortController();
    this.current = { controller, tool, task };
    const deadline = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(ms),
    ]);
    try {
      const value = await work(deadline);
      deadline.throwIfAborted();
      return value;
    } finally {
      this.current = undefined;
      if (!background) this.last = Date.now();
      this.schedule();
    }
  }

  private async predict(
    r: Registration,
    release: string,
    view: Packet,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const packet = { op: "predict", ...modelIdentity(r), release, view };
    const result = await this.port.request("agent", packet, signal);
    const decision = assignmentDecisionSchema.parse(result.decision);
    if (
      decision.kind === "action" &&
      !r.grant.operations.includes(decision.operation)
    )
      throw new Error("Unapproved operation.");
    return decision;
  }

  async decision(
    r: BoundRegistration,
    request: { release: string; id: string; read: () => Packet },
    signal: AbortSignal,
  ) {
    const { release, id } = request;
    const until = Math.min(
      Date.now() + 25000,
      r.session.expires_at,
      r.grant.expires_at,
    );
    if (!this.foregroundAvailable) throw new Error("Specialist runtime busy.");
    if (this.activeShadow) {
      const controller = new AbortController();
      this.waiting = { controller, tool: r.grant.id, task: id };
      const waitingSignal = AbortSignal.any([signal, controller.signal]);
      try {
        await this.waitForActive(this.activeShadow, waitingSignal, until);
        await assertCurrent(r);
        waitingSignal.throwIfAborted();
        if (
          this.owner.registration(r.grant.id).epoch !== r.epoch ||
          !this.owner.learning.isUsable(r.grant.id, release)
        )
          throw new Error("Specialist authority changed while waiting.");
      } finally {
        this.waiting = undefined;
        this.schedule();
      }
    }
    signal.throwIfAborted();
    const remaining = until - Date.now();
    if (remaining <= 0) throw new Error("Local prediction timed out.");
    return this.exclusive(
      r.grant.id,
      remaining,
      (deadline) =>
        this.predict(
          r,
          release,
          request.read(),
          AbortSignal.any([deadline, signal]),
        ),
      { task: id },
    );
  }

  // Waiting consumes the existing inference budget. No queued shadow can
  // overtake this call and the teacher never waits for a shadow.
  private async waitForActive(
    active: Promise<void>,
    signal: AbortSignal,
    until: number,
  ) {
    const limit = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.max(0, until - Date.now())),
    ]);
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(limit.reason);
      limit.throwIfAborted();
      limit.addEventListener("abort", abort, { once: true });
      void active.then(() => {
        limit.removeEventListener("abort", abort);
        resolve();
      });
    });
  }

  private shadowMetric(tool: string, event: string) {
    if (this.closed) return;
    try {
      this.owner.metric(tool, event);
    } catch {
      process.stderr.write("Unable to record specialist shadow metric.\n");
    }
  }

  shadow(
    r: BoundRegistration,
    release: string,
    id: string,
    read: () => Packet,
  ) {
    if (this.closed || !r.grant.permissions.includes("shadow")) return;
    const tool = r.grant.id;
    try {
      const expires = Math.min(
        Date.now() + 30000,
        r.grant.expires_at,
        r.session.expires_at,
      );
      this.shadows.submit(
        { tool, task: id, release, epoch: r.epoch, expires },
        read(),
      );
      this.schedule();
    } catch {
      this.shadowMetric(tool, "shadow_dropped");
    }
  }

  private schedule() {
    if (
      this.closed ||
      this.scheduled ||
      this.busy ||
      this.checkingTraining ||
      !this.shadows.size
    )
      return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      if (this.closed || this.busy || this.checkingTraining) return;
      const item = this.shadows.take();
      if (!item) return;
      this.activeShadow = this.runShadow(item).finally(() => {
        this.activeShadow = undefined;
        this.schedule();
      });
    });
  }

  private async runShadow(item: Snapshot) {
    const { tool, task, release, epoch, expires } = item;
    try {
      const remaining = expires - Date.now();
      if (remaining <= 0) return this.shadowMetric(tool, "shadow_expired");
      await this.exclusive(
        tool,
        remaining,
        async (signal) => {
          const r = this.owner.registration(tool);
          await assertCurrent(r);
          signal.throwIfAborted();
          if (
            r.epoch !== epoch ||
            !r.grant.permissions.includes("shadow") ||
            Date.now() >= expires ||
            !this.owner.learning.isUsable(tool, release)
          )
            throw new Error("Stale shadow snapshot.");
          await this.predict(
            r,
            release,
            JSON.parse(item.bytes.toString("utf8")),
            signal,
          );
        },
        { task, background: true },
      );
      this.shadowMetric(
        tool,
        Date.now() < expires ? "shadow_completed" : "shadow_expired",
      );
    } catch {
      this.shadowMetric(
        tool,
        Date.now() >= expires ? "shadow_expired" : "shadow_dropped",
      );
    }
  }
  trackStage(r: Registration) {
    this.owner.db
      .prepare("INSERT OR IGNORE INTO specialist_staging VALUES(?,?)")
      .run(r.grant.id, r.compat);
  }
  async recoverStages() {
    if (this.closed || this.busy) return;
    const row = this.owner.db
      .prepare("SELECT tool,compat FROM specialist_staging LIMIT 1")
      .get();
    if (!row) return;
    const tool = String(row.tool),
      compat = String(row.compat);
    const known = this.owner.db
      .prepare("SELECT id FROM learning_releases WHERE tool=? AND compat=?")
      .all(tool, compat)
      .map((r) => String(r.id));
    await this.exclusive(tool, 30000, async (signal) => {
      const result = await this.port.request(
        "model",
        { op: "reap", tool, compat, known },
        signal,
      );
      if (!Number.isSafeInteger(result.removed))
        throw new Error("Unconfirmed adapter cleanup.");
      this.owner.db
        .prepare("DELETE FROM specialist_staging WHERE tool=? AND compat=?")
        .run(tool, compat);
    });
  }
  async verify(r: Registration, release: string, signal: AbortSignal) {
    const verified = await this.port.request(
      "model",
      { op: "verify", ...modelIdentity(r), release },
      signal,
    );
    if (verified.release !== release)
      throw new Error("Adapter binding mismatch.");
  }
  async train(r: Registration) {
    const { grant } = r;
    const tool = grant.id;
    if (this.busy || !grant.permissions.includes("train")) return false;
    await assertCurrent(r);
    if (
      this.closed ||
      this.busy ||
      this.owner.registration(tool).epoch !== r.epoch
    )
      return false;
    const store = this.owner.learning;
    const job = store.next(tool, Date.now(), {
      replay: grant.permissions.includes("replay"),
    });
    if (!job) return false;
    try {
      await this.exclusive(tool, 1800000, async (signal) => {
        const demonstrations = [...job.examples, ...job.replay];
        const assignments = [...job.assignments, ...job.replayAssignments];
        const examples: unknown[] = [];
        if (job.examples.length !== 10) throw new Error("Corrupt reservation.");
        for (const [index, demo] of demonstrations.entries()) {
          const steps = (demo as { steps: unknown[] }).steps;
          const projection = await this.port.request(
            "agent",
            { op: "examples", demonstrations: [demo] },
            signal,
          );
          if (
            !Array.isArray(projection.examples) ||
            projection.examples.length !== steps.length
          )
            throw new Error("Incomplete batch projection.");
          const checked = await this.port.request(
            "model",
            {
              op: "qualify",
              ...modelIdentity(r),
              release: job.parent,
              examples: projection.examples,
            },
            signal,
          );
          if (
            checked.release !== job.parent ||
            typeof checked.eligible !== "boolean"
          )
            throw new Error("Incorrect qualification receipt.");
          if (!checked.eligible) {
            store.exclude(tool, job.id, assignments[index]!);
            this.owner.metric(tool, "demo_oversize");
            return null;
          }
          examples.push(...projection.examples);
        }
        await assertCurrent(r);
        if (this.owner.registration(tool).epoch !== r.epoch)
          throw new Error("Consent changed.");
        this.trackStage(r);
        const reply = await this.port.request(
          "model",
          {
            op: "train",
            ...modelIdentity(r),
            release: job.parent,
            examples,
          },
          signal,
        );
        const release = hex.parse(reply.release);
        await this.verify(r, release, signal);
        await assertCurrent(r);
        signal.throwIfAborted();
        if (this.owner.registration(tool).epoch !== r.epoch)
          throw new Error("Consent changed.");
        store.install(tool, job.id, release);
        this.owner.metric(tool, "training_installed");
        return release;
      });
    } catch {
      if (!this.closed) {
        this.owner.metric(tool, "training_failed");
        try {
          store.fail(tool, job.id, "training_failed");
        } catch (e) {
          if (
            this.owner.registrations().includes(tool) &&
            this.owner.registration(tool).epoch === r.epoch
          )
            throw e;
        }
      }
    }
    return true;
  }
  private cursor = 0;
  async idle() {
    if (this.closed || this.checkingTraining || Date.now() - this.last < 3000)
      return;
    // Let a short burst drain before starting a non-preemptible batch.
    // New arrivals cannot extend an existing deferral.
    if (this.shadows.size) {
      this.trainingDeferredUntil ??= Date.now() + 15000;
      if (Date.now() < this.trainingDeferredUntil) return;
    }
    this.trainingDeferredUntil = undefined;
    this.checkingTraining = true;
    try {
      if (this.activeShadow) await this.activeShadow;
      if (!this.closed && !this.busy) await this.trainDue();
    } finally {
      this.checkingTraining = false;
      this.schedule();
    }
  }

  private async trainDue() {
    const ids = this.owner.registrations();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(this.cursor + i) % ids.length]!;
      const state = this.owner.learning.status(id);
      if (
        !state.queued ||
        state.pauseReason ||
        state.active ||
        (state.nextRetryAt ?? 0) > Date.now()
      )
        continue;
      try {
        if (await this.train(this.owner.registration(id))) {
          this.cursor = (this.cursor + i + 1) % ids.length;
          return;
        }
      } catch {
        if (this.closed) return;
        this.owner.metric(id, "qualification_failed");
      }
    }
  }
}
