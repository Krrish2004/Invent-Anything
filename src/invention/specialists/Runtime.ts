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
export class Runtime {
  private current:
    | { controller: AbortController; tool: string; task?: string | undefined }
    | undefined;
  private last = 0;
  private closed = false;
  constructor(
    readonly owner: Coordinator,
    readonly port: WorkerPort,
  ) {}
  get busy() {
    return !!this.current;
  }
  abort(tool: string, task?: string) {
    if (this.current?.tool === tool && (!task || this.current.task === task))
      this.current.controller.abort();
  }
  close() {
    this.closed = true;
    this.current?.controller.abort();
    this.port.close();
  }
  async exclusive<T>(
    tool: string,
    ms: number,
    work: (signal: AbortSignal) => Promise<T>,
    task?: string,
  ) {
    if (this.closed || this.current)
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
      this.last = Date.now();
    }
  }
  async decision(
    r: Registration,
    release: string,
    view: Packet,
    id: string,
    shadow: boolean,
    signal: AbortSignal,
  ) {
    return this.exclusive(
      r.grant.id,
      shadow ? 30000 : 25000,
      async (deadline) => {
        const packet = { op: "predict", ...modelIdentity(r), release, view };
        const result = await this.port.request(
          "agent",
          packet,
          AbortSignal.any([deadline, signal]),
        );
        const decision = assignmentDecisionSchema.parse(result.decision);
        if (
          decision.kind === "action" &&
          !r.grant.operations.includes(decision.operation)
        )
          throw new Error("Unapproved operation.");
        return decision;
      },
      id,
    );
  }
  shadow(r: Registration, release: string, view: Packet, id: string) {
    if (!r.grant.permissions.includes("shadow")) return;
    const tool = r.grant.id;
    if (this.busy) {
      this.owner.metric(tool, "shadow_skipped");
      return;
    }
    void this.decision(
      r,
      release,
      view,
      id,
      true,
      new AbortController().signal,
    ).then(
      () => {
        if (!this.closed) this.owner.metric(tool, "shadow_completed");
      },
      () => {
        if (!this.closed) this.owner.metric(tool, "shadow_dropped");
      },
    );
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
    if (this.busy) return false;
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
    if (this.closed || this.busy || Date.now() - this.last < 3000) return;
    const ids = this.owner.registrations();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[(this.cursor + i) % ids.length]!;
      if (!this.owner.learning.status(id).queued) continue;
      try {
        if (await this.train(this.owner.registration(id))) {
          this.cursor = (this.cursor + i + 1) % ids.length;
          return;
        }
      } catch {
        this.owner.metric(id, "qualification_failed");
      }
    }
  }
}
