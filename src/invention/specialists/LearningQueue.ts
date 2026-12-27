import { randomUUID } from "node:crypto";
import {
  BATCH_SIZE,
  CORRECTIONS,
  identity,
  LearningDatabase,
  LINEAGE,
  lists,
  releaseDigest,
  RETENTION,
  safeTime,
  stringValues,
  type Demo,
  type Tool,
} from "./LearningDatabase.js";

const TRAIN_LEASE = 31 * 60 * 1000;
const RETRY_DELAYS = [60_000, 300_000] as const;
const BATCH_PAUSED = "training_retries_exhausted";

export interface LearningBatch {
  /** Per-attempt fence. Pass this token to install or fail. */
  id: string;
  batchId: string;
  parent: string;
  expectedGeneration: number;
  attempt: number;
  examples: unknown[];
  assignments: string[];
  replay: unknown[];
  replayAssignments: string[];
}

interface BatchRow {
  id: string;
  state: "reserved" | "active" | "retry" | "paused";
  attempt_id: string | null;
  attempts: number;
  parent: string | null;
  generation: number | null;
  replay: string | null;
  due_at: number;
}
export class LearningQueue extends LearningDatabase {
  // oxlint-disable-next-line max-params -- Retention options extend the synchronous coordinator API.
  record(
    tool: string,
    assignment: string,
    payload: unknown,
    now = Date.now(),
    options: { expiresAt?: number } = {},
  ): void {
    identity(assignment, "assignment ID");
    safeTime(now);
    const expiry = options.expiresAt ?? now + RETENTION;
    safeTime(expiry);
    if (expiry <= now) throw new Error("The demonstration grant has expired.");
    if (payload === null || typeof payload !== "object")
      throw new Error("Invalid demonstration.");
    const { steps, corrections, operations } = payload as Record<
      string,
      unknown
    >;
    if (!Array.isArray(steps) || steps.length < 1 || steps.length > 32)
      throw new Error(
        "A demonstration needs one to 32 authorized teaching steps.",
      );
    const indexedOperations = stringValues(operations, "operations");
    const indexedCorrections = stringValues(corrections, "corrections").filter(
      (value) => CORRECTIONS.some((category) => category === value),
    );
    this.atomic(() => {
      const registration = this.tool(tool);
      if (
        this.get(
          "SELECT 1 FROM learning_demos WHERE tool = ? AND assignment = ?",
          tool,
          assignment,
        )
      )
        return;
      const sealed = this.codec.seal(payload);
      if (
        typeof sealed !== "string" ||
        Buffer.byteLength(sealed) > 4 * 1024 * 1024
      )
        throw new Error(
          "The sealed demonstration exceeds the learning store limit.",
        );
      this.run(
        `INSERT INTO learning_demos (tool, assignment, compat, payload, metadata, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        tool,
        assignment,
        registration.compat,
        sealed,
        this.codec.seal({
          operations: indexedOperations,
          corrections: indexedCorrections,
        }),
        Math.min(expiry, now + RETENTION),
      );
      this.reserve(registration, now);
    });
  }

  next(
    tool: string,
    now = Date.now(),
    options: { replay?: boolean } = {},
  ): LearningBatch | null {
    safeTime(now);
    return this.atomic(() => {
      const registration = this.tool(tool);
      this.expireTool(registration, now);
      if (registration.pause_reason !== null) return null;
      this.reserve(registration, now);
      const batch = this.firstBatch(tool);
      if (!batch || batch.state === "paused" || batch.due_at > now) return null;
      if (batch.state === "active") {
        this.retry(tool, batch, now);
        return null;
      }
      if (
        batch.parent !== null &&
        (batch.parent !== registration.head ||
          batch.generation !== registration.generation)
      )
        throw new Error(
          "The training reservation belongs to an out-of-date head.",
        );

      const selected = this.newExamples(tool, batch.id);
      const replay =
        batch.replay === null
          ? options.replay === true
            ? this.replay(registration, now)
            : []
          : this.readDemos(tool, lists(batch.replay), now);
      if (
        selected.length !== BATCH_SIZE ||
        (replay.length > 0 && options.replay !== true)
      ) {
        this.run("DELETE FROM learning_batches WHERE tool = ?", tool);
        this.reserve(registration, now);
        return null;
      }
      const id = randomUUID();
      const replayAssignments = replay.map((row) => row.assignment);
      this.run(
        `UPDATE learning_batches SET state = 'active', attempt_id = ?, attempts = attempts + 1, parent = ?,
         generation = ?, replay = ?, due_at = ? WHERE tool = ? AND id = ?`,
        id,
        registration.head,
        registration.generation,
        JSON.stringify(replayAssignments),
        now + TRAIN_LEASE,
        tool,
        batch.id,
      );
      return {
        id,
        batchId: batch.id,
        parent: registration.head,
        expectedGeneration: registration.generation,
        attempt: batch.attempts + 1,
        assignments: selected.map((row) => row.assignment),
        examples: selected.map((row) => this.codec.open(row.payload)),
        replayAssignments,
        replay: replay.map((row) => this.codec.open(row.payload)),
      };
    });
  }

  install(
    tool: string,
    batchId: string,
    release: string,
    now = Date.now(),
  ): void {
    releaseDigest(release);
    safeTime(now);
    this.atomic(() => {
      const registration = this.tool(tool);
      const batch = this.activeBatch(tool, batchId);
      this.requireCurrentJob(registration, batch, now);
      const assignments = this.newExamples(tool, batch.id).map(
        (row) => row.assignment,
      );
      if (assignments.length !== BATCH_SIZE)
        throw new Error(
          "A training reservation requires ten new demonstrations.",
        );
      const replay = lists(batch.replay);
      this.readDemos(tool, [...assignments, ...replay], now);
      const parent = this.release(tool, registration.head);
      this.addRelease(registration, release, parent.batches + 1, [
        ...assignments.map((assignment) => ({
          assignment,
          kind: "new" as const,
        })),
        ...replay.map((assignment) => ({
          assignment,
          kind: "replay" as const,
        })),
      ]);
      this.run(
        "DELETE FROM learning_batches WHERE tool = ? AND id = ?",
        tool,
        batch.id,
      );
      this.run(
        "UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND state = 'active'",
        tool,
      );
      if ((parent.batches + 1) % 5 === 0)
        this.run(
          "INSERT INTO learning_gepa (tool, interval_head, state) VALUES (?, ?, 'waiting')",
          tool,
          release,
        );
    });
  }

  fail(tool: string, batchId: string, _reason: string, now = Date.now()): void {
    safeTime(now);
    this.atomic(() => {
      const registration = this.tool(tool);
      const batch = this.activeBatch(tool, batchId);
      this.requireCurrentJob(registration, batch, now);
      this.retry(tool, batch, now);
    });
  }

  exclude(
    tool: string,
    attemptId: string,
    assignment: string,
    now = Date.now(),
  ): void {
    safeTime(now);
    this.atomic(() => {
      const registration = this.tool(tool);
      const batch = this.activeBatch(tool, attemptId);
      this.requireCurrentJob(registration, batch, now);
      const reserved = this.get(
        "SELECT 1 FROM learning_reservations WHERE tool = ? AND batch = ? AND assignment = ?",
        tool,
        batch.id,
        assignment,
      );
      if (reserved === undefined && !lists(batch.replay).includes(assignment))
        throw new Error(
          "The selected demonstration does not belong to the active training attempt.",
        );
      this.run(
        "UPDATE learning_demos SET excluded = 1, payload = NULL, metadata = NULL WHERE tool = ? AND assignment = ?",
        tool,
        assignment,
      );
      this.run(
        `UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND state = 'active'
         AND EXISTS (SELECT 1 FROM json_each(learning_gepa.examples) WHERE value = ?)`,
        tool,
        assignment,
      );
      this.run("DELETE FROM learning_batches WHERE tool = ?", tool);
      this.expireTool(registration, now);
      this.reserve(registration, now);
    });
  }

  resume(tool: string, now = Date.now()): void {
    safeTime(now);
    this.atomic(() => {
      const registration = this.tool(tool);
      if (registration.pause_reason === null) return;
      this.run(
        "UPDATE learning_tools SET pause_reason = NULL WHERE tool = ?",
        tool,
      );
      this.run(
        `UPDATE learning_batches SET state = 'reserved', attempts = 0, parent = NULL, generation = NULL,
         replay = NULL, due_at = 0 WHERE tool = ? AND state = 'paused'`,
        tool,
      );
      this.expireTool(registration, now);
      this.reserve(registration, now);
    });
  }

  expire(now = Date.now()): number {
    safeTime(now);
    return this.atomic(() => {
      let removed = 0;
      for (const registration of this.all<Tool>(
        `SELECT DISTINCT t.* FROM learning_tools t JOIN learning_demos d USING (tool)
         WHERE d.payload IS NOT NULL AND d.expires_at <= ?`,
        now,
      ))
        removed += this.expireTool(registration, now);
      return removed;
    });
  }

  protected firstBatch(tool: string): BatchRow | undefined {
    return this.get<BatchRow>(
      "SELECT * FROM learning_batches WHERE tool = ? ORDER BY seq LIMIT 1",
      tool,
    );
  }

  private activeBatch(tool: string, token: string): BatchRow {
    const batch = this.get<BatchRow>(
      "SELECT * FROM learning_batches WHERE tool = ? AND attempt_id = ? AND state = 'active'",
      tool,
      token,
    );
    if (batch === undefined)
      throw new Error("The training attempt is no longer active.");
    return batch;
  }

  private newExamples(tool: string, batch: string): Demo[] {
    return this.all<Demo>(
      `SELECT d.assignment, d.payload, d.metadata FROM learning_reservations r
       JOIN learning_demos d USING (tool, assignment) WHERE r.tool = ? AND r.batch = ?
       AND d.payload IS NOT NULL AND d.revoked = 0 ORDER BY d.seq, d.assignment`,
      tool,
      batch,
    );
  }

  private replay(registration: Tool, now: number): Demo[] {
    const rows = this.all<Pick<Demo, "assignment" | "metadata">>(
      `${LINEAGE} SELECT d.assignment, d.metadata FROM learning_demos d
       WHERE d.tool = ?1 AND d.payload IS NOT NULL AND d.revoked = 0 AND d.expires_at > ?3
       AND EXISTS (SELECT 1 FROM learning_release_inputs i JOIN lineage l ON l.id = i.release
         WHERE i.tool = d.tool AND i.assignment = d.assignment AND i.kind = 'new')
       ORDER BY d.assignment`,
      { 1: registration.tool, 2: registration.head, 3: now },
    );
    const candidates = rows.map((row) => ({
      row,
      operations: this.metadata(row).operations,
    }));
    const frequencies = new Map<string, number>();
    for (const { operations } of candidates)
      for (const operation of operations)
        frequencies.set(operation, (frequencies.get(operation) ?? 0) + 1);
    const rarity = (operations: string[]) =>
      operations.reduce(
        (minimum, operation) => Math.min(minimum, frequencies.get(operation)!),
        Number.MAX_SAFE_INTEGER,
      );
    const selected = candidates
      .map(({ row, operations }) => ({ row, rarity: rarity(operations) }))
      .sort((left, right) => left.rarity - right.rarity)
      .slice(0, BATCH_SIZE)
      .map(({ row }) => row.assignment);
    return this.readDemos(registration.tool, selected, now);
  }

  private retry(tool: string, batch: BatchRow, now: number): void {
    const delay = RETRY_DELAYS[batch.attempts - 1];
    if (delay === undefined) {
      this.run(
        "UPDATE learning_batches SET state = 'paused', attempt_id = NULL, due_at = 0 WHERE tool = ? AND id = ?",
        tool,
        batch.id,
      );
      this.run(
        "UPDATE learning_tools SET pause_reason = ? WHERE tool = ?",
        BATCH_PAUSED,
        tool,
      );
    } else {
      this.run(
        "UPDATE learning_batches SET state = 'retry', attempt_id = NULL, due_at = ? WHERE tool = ? AND id = ?",
        now + delay,
        tool,
        batch.id,
      );
    }
  }

  protected expireTool(registration: Tool, now: number): number {
    const { tool } = registration;
    const affectedBatch = this.get<{ seq: number }>(
      `SELECT b.seq FROM learning_batches b
       JOIN learning_demos d ON d.tool = b.tool AND d.payload IS NOT NULL AND d.expires_at <= ?
       WHERE b.tool = ? AND (
         EXISTS (SELECT 1 FROM learning_reservations r WHERE r.tool = b.tool AND r.batch = b.id AND r.assignment = d.assignment)
         OR EXISTS (SELECT 1 FROM json_each(b.replay) j WHERE j.value = d.assignment)
       ) ORDER BY b.seq LIMIT 1`,
      now,
      tool,
    );
    this.run(
      `UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND state = 'active'
       AND EXISTS (SELECT 1 FROM json_each(learning_gepa.examples) j
         JOIN learning_demos d ON d.tool = learning_gepa.tool AND d.assignment = j.value AND d.expires_at <= ?)`,
      tool,
      now,
    );
    const changes = this.run(
      "UPDATE learning_demos SET payload = NULL, metadata = NULL WHERE tool = ? AND payload IS NOT NULL AND expires_at <= ?",
      tool,
      now,
    );
    if (affectedBatch !== undefined) {
      this.run(
        "DELETE FROM learning_batches WHERE tool = ? AND seq >= ?",
        tool,
        affectedBatch.seq,
      );
      this.reserve(registration, now);
    }
    return changes;
  }
}
