import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { learningSchema } from "./LearningSchema.js";

export const BATCH_SIZE = 10;
export const RETENTION = 90 * 24 * 60 * 60 * 1000;
export const CORRECTIONS = [
  "missing_output",
  "missed_check",
  "wrong_operation",
  "invalid_arguments",
  "stale_state",
  "incomplete_evidence",
] as const;
export type Correction = (typeof CORRECTIONS)[number];

export interface LearningPayloadCodec {
  seal(value: unknown): string;
  open(value: string): unknown;
}

export interface Tool {
  tool: string;
  compat: string;
  zero_release: string;
  head: string;
  threshold: number;
  generation: number;
  pause_reason: string | null;
}
export interface Demo {
  assignment: string;
  payload: string;
  metadata: string;
}
interface Release {
  id: string;
  parent: string | null;
  compat: string;
  batches: number;
  state: "clean" | "quarantined" | "discarded";
}
export const LINEAGE = `WITH RECURSIVE lineage(id, parent, distance) AS (
  SELECT id, parent, 0 FROM learning_releases WHERE tool = ?1 AND id = ?2
  UNION ALL
  SELECT r.id, r.parent, lineage.distance + 1
  FROM learning_releases r JOIN lineage ON r.id = lineage.parent
  WHERE r.tool = ?1
)`;

export const lists = (value: string | null): string[] =>
  value === null ? [] : (JSON.parse(value) as string[]);

export const identity = (value: string, name: string) => {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 512 ||
    value.includes("\0")
  )
    throw new Error(`Invalid ${name}.`);
};

export const releaseDigest = (value: string) => {
  if (!/^[a-f0-9]{64}$/u.test(value))
    throw new Error("Invalid release digest.");
};

export const thresholdValue = (value: number) => {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error("Activation threshold must be a positive integer.");
};

export const safeTime = (value: number) => {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER - RETENTION
  )
    throw new Error("Invalid learning timestamp.");
};

export const stringValues = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || value.length > 128)
    throw new Error(`Invalid demonstration ${name}.`);
  for (const field of value) identity(field as string, name);
  return [...new Set(value as string[])].sort();
};

export class LearningDatabase {
  constructor(
    private readonly db: DatabaseSync,
    protected readonly codec: LearningPayloadCodec = {
      seal: (value) => JSON.stringify(value),
      open: (value) => JSON.parse(value) as unknown,
    },
  ) {
    db.exec(learningSchema);
  }

  protected atomic<T>(body: () => T): T {
    this.db.exec("SAVEPOINT ia_learning");
    try {
      const result = body();
      this.db.exec("RELEASE ia_learning");
      return result;
    } catch (cause) {
      this.db.exec("ROLLBACK TO ia_learning; RELEASE ia_learning");
      throw cause;
    }
  }

  protected get<T>(
    sql: string,
    ...values: Array<SQLInputValue | Record<string, SQLInputValue>>
  ): T | undefined {
    return this.db.prepare(sql).get(...(values as SQLInputValue[])) as
      | T
      | undefined;
  }

  protected all<T>(
    sql: string,
    ...values: Array<SQLInputValue | Record<string, SQLInputValue>>
  ): T[] {
    return this.db.prepare(sql).all(...(values as SQLInputValue[])) as T[];
  }

  protected run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...values).changes);
  }

  protected count(sql: string, ...values: SQLInputValue[]): number {
    return this.get<{ n: number }>(sql, ...values)!.n;
  }

  protected tool(tool: string): Tool {
    const row = this.get<Tool>(
      "SELECT * FROM learning_tools WHERE tool = ?",
      tool,
    );
    if (row === undefined) throw new Error("Unknown learning registration.");
    return row;
  }

  protected release(tool: string, release: string): Release {
    const row = this.get<Release>(
      "SELECT * FROM learning_releases WHERE tool = ? AND id = ?",
      tool,
      release,
    );
    if (row === undefined) throw new Error("Unknown specialist release.");
    return row;
  }

  protected lineage(registration: Tool): string[] {
    return this.all<{ id: string }>(
      `${LINEAGE} SELECT id FROM lineage ORDER BY distance`,
      { 1: registration.tool, 2: registration.head },
    ).map((row) => row.id);
  }

  protected trainedCount(registration: Tool): number {
    return this.get<{ n: number }>(
      `${LINEAGE} SELECT count(DISTINCT i.assignment) AS n FROM lineage
       JOIN learning_release_inputs i ON i.release = lineage.id AND i.tool = ?1 AND i.kind = 'new'
       JOIN learning_demos d ON d.tool = i.tool AND d.assignment = i.assignment AND d.revoked = 0`,
      { 1: registration.tool, 2: registration.head },
    )!.n;
  }

  private pendingSql(select: string): string {
    return `${LINEAGE}
      SELECT ${select} FROM learning_demos d
      WHERE d.tool = ?1 AND d.compat = ?3 AND d.revoked = 0
      AND d.payload IS NOT NULL AND d.expires_at > ?4
      AND NOT EXISTS (SELECT 1 FROM learning_reservations r
        WHERE r.tool = d.tool AND r.assignment = d.assignment)
      AND NOT EXISTS (SELECT 1 FROM learning_release_inputs i JOIN lineage l ON l.id = i.release
        WHERE i.tool = d.tool AND i.assignment = d.assignment AND i.kind = 'new')`;
  }

  private pendingBindings(registration: Tool, now: number) {
    return {
      1: registration.tool,
      2: registration.head,
      3: registration.compat,
      4: now,
    };
  }

  protected available(registration: Tool, now: number): number {
    return this.get<{ n: number }>(
      this.pendingSql("count(*) AS n"),
      this.pendingBindings(registration, now),
    )!.n;
  }

  protected reserve(registration: Tool, now: number): void {
    if (registration.pause_reason !== null) return;
    const { tool } = registration;
    for (;;) {
      const candidates = this.all<{ assignment: string }>(
        this.pendingSql("d.assignment") +
          " ORDER BY d.seq, d.assignment LIMIT 10",
        this.pendingBindings(registration, now),
      );
      if (candidates.length < BATCH_SIZE) return;
      const batch = randomUUID();
      this.run(
        "INSERT INTO learning_batches (tool, id, state) VALUES (?, ?, 'reserved')",
        tool,
        batch,
      );
      for (const { assignment } of candidates)
        this.run(
          "INSERT INTO learning_reservations VALUES (?, ?, ?)",
          tool,
          batch,
          assignment,
        );
    }
  }

  protected readDemos(
    tool: string,
    assignments: string[],
    now: number,
  ): Demo[] {
    return assignments.map((assignment) => {
      const row = this.get<Demo>(
        `SELECT assignment, payload, metadata FROM learning_demos
         WHERE tool = ? AND assignment = ? AND payload IS NOT NULL AND revoked = 0 AND expires_at > ?`,
        tool,
        assignment,
        now,
      );
      if (row === undefined)
        throw new Error("A job demonstration has expired or been withdrawn.");
      return row;
    });
  }

  protected metadata(demo: Pick<Demo, "metadata">): {
    operations: string[];
    corrections: string[];
  } {
    return this.codec.open(demo.metadata) as {
      operations: string[];
      corrections: string[];
    };
  }

  protected requireCurrentJob(
    registration: Tool,
    job: {
      parent: string | null;
      generation: number | null;
      due_at: number | null;
    },
    now: number,
  ): void {
    if (
      job.due_at === null ||
      job.due_at <= now ||
      job.parent !== registration.head ||
      job.generation !== registration.generation ||
      registration.pause_reason === "consent_revoked"
    )
      throw new Error("The job lease, installed head or consent has changed.");
  }

  protected addRelease(
    registration: Tool,
    release: string,
    batches: number,
    inputs: { assignment: string; kind: "new" | "replay" | "gepa" }[],
  ): void {
    const { tool, compat, head, generation } = registration;
    this.run(
      "INSERT INTO learning_releases (tool, id, compat, parent, batches, state) VALUES (?, ?, ?, ?, ?, 'clean')",
      tool,
      release,
      compat,
      head,
      batches,
    );
    for (const { assignment, kind } of inputs)
      this.run(
        "INSERT INTO learning_release_inputs VALUES (?, ?, ?, ?)",
        tool,
        release,
        assignment,
        kind,
      );
    const updated = this.run(
      `UPDATE learning_tools SET head = ?, generation = generation + 1
       WHERE tool = ? AND head = ? AND generation = ? AND compat = ?`,
      release,
      tool,
      head,
      generation,
      compat,
    );
    if (updated !== 1) throw new Error("The installed learning head changed.");
  }

  protected invalidate(tool: string, releases: string[]): void {
    for (const release of releases)
      this.run(
        "UPDATE learning_releases SET state = 'quarantined' WHERE tool = ? AND id = ?",
        tool,
        release,
      );
  }

  protected cancelJobs(tool: string): void {
    this.run("DELETE FROM learning_batches WHERE tool = ?", tool);
    this.run(
      "UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND state != 'closed'",
      tool,
    );
  }

  protected closeGepa(tool: string, interval: string): void {
    this.run(
      "UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND interval_head = ?",
      tool,
      interval,
    );
  }
}
