import type { DatabaseSync } from "node:sqlite";
import type {
  AssignmentActor,
  AssignmentRecord,
  EffectRecord,
} from "./AssignmentRecords.js";

export class AssignmentPersistence {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS specialist_assignments (
        id TEXT PRIMARY KEY, data TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS specialist_assignment_requests (
        assignment_id TEXT NOT NULL REFERENCES specialist_assignments(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL, digest TEXT NOT NULL, response TEXT NOT NULL,
        sealed INTEGER NOT NULL,
        PRIMARY KEY (assignment_id, request_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS specialist_assignment_effects (
        assignment_id TEXT NOT NULL REFERENCES specialist_assignments(id) ON DELETE CASCADE,
        effect_id TEXT NOT NULL, logical_id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY (assignment_id, effect_id), UNIQUE (assignment_id, logical_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS specialist_assignment_steps (
        assignment_id TEXT NOT NULL REFERENCES specialist_assignments(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL,
        attempt INTEGER NOT NULL, sealed_pair TEXT,
        PRIMARY KEY (assignment_id, ordinal)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS specialist_assignment_takeover (
        assignment_id TEXT PRIMARY KEY REFERENCES specialist_assignments(id) ON DELETE CASCADE,
        version INTEGER NOT NULL, acknowledged INTEGER NOT NULL
      ) STRICT;
    `);
  }

  transaction<T>(action: () => T): T {
    this.db.exec("SAVEPOINT ia_assignment");
    try {
      const result = action();
      this.db.exec("RELEASE ia_assignment");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK TO ia_assignment; RELEASE ia_assignment");
      throw error;
    }
  }

  get(id: string): AssignmentRecord | undefined {
    return this.read(
      "SELECT data FROM specialist_assignments WHERE id = ?",
      id,
    );
  }

  put(row: AssignmentRecord): void {
    this.db
      .prepare(`
      INSERT INTO specialist_assignments(id, data) VALUES (?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data
    `)
      .run(row.id, JSON.stringify(row));
  }

  effect(id: string, effectId: string): EffectRecord | undefined {
    return this.read(
      "SELECT data FROM specialist_assignment_effects WHERE assignment_id = ? AND effect_id = ?",
      id,
      effectId,
    );
  }

  logicalEffect(id: string, actionId: string): EffectRecord | undefined {
    return this.read(
      "SELECT data FROM specialist_assignment_effects WHERE assignment_id = ? AND logical_id = ?",
      id,
      actionId,
    );
  }

  putEffect(id: string, effect: EffectRecord): void {
    this.db
      .prepare(`
      INSERT INTO specialist_assignment_effects(assignment_id, effect_id, logical_id, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(assignment_id, effect_id) DO UPDATE SET data = excluded.data
    `)
      .run(id, effect.id, effect.logical_id, JSON.stringify(effect));
  }

  request(id: string, requestId: string) {
    const row = this.db
      .prepare(`
      SELECT digest, response FROM specialist_assignment_requests
      WHERE assignment_id = ? AND request_id = ?
    `)
      .get(id, requestId);
    return row === undefined
      ? undefined
      : {
          digest: String(row.digest),
          response: String(row.response),
        };
  }

  recordRequest(
    id: string,
    requestId: string,
    digest: string,
    response: string,
  ): void {
    this.db
      .prepare(
        "INSERT INTO specialist_assignment_requests VALUES (?, ?, ?, ?, 0)",
      )
      .run(id, requestId, digest, response);
  }

  step(
    row: AssignmentRecord,
    actor: AssignmentActor,
    event: string,
    pair: string | null,
  ): void {
    this.db
      .prepare(
        "INSERT INTO specialist_assignment_steps VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(row.id, row.version, actor, event, row.attempt, pair);
  }

  teacherSteps(id: string): string[] {
    return this.db
      .prepare(`
      SELECT sealed_pair FROM specialist_assignment_steps
      WHERE assignment_id = ? AND actor = 'teacher' AND sealed_pair IS NOT NULL
      ORDER BY ordinal
    `)
      .all(id)
      .map(({ sealed_pair }) => String(sealed_pair));
  }

  takeover(row: AssignmentRecord, acknowledged: boolean): void {
    this.db
      .prepare(`
      INSERT INTO specialist_assignment_takeover VALUES (?, ?, ?)
      ON CONFLICT(assignment_id) DO UPDATE SET version = excluded.version, acknowledged = excluded.acknowledged
    `)
      .run(row.id, row.version, Number(acknowledged));
  }

  stepsAfter(id: string, version: number) {
    const rows = this.db
      .prepare(`
      SELECT ordinal AS version, actor, event, attempt
      FROM specialist_assignment_steps WHERE assignment_id = ? AND ordinal > ?
      ORDER BY ordinal LIMIT 33
    `)
      .all(id, version);
    return {
      events: rows.slice(0, 32),
      next_after_version: rows.length > 32 ? rows[31]?.version : null,
    };
  }

  activePins(tool: string): string[] {
    return this.db
      .prepare(`
      SELECT DISTINCT json_extract(data, '$.release') AS release
      FROM specialist_assignments
      WHERE json_extract(data, '$.tool') = ?
        AND (json_extract(data, '$.state') NOT IN ('completed', 'cancelled')
             OR json_extract(data, '$.pending') IS NOT NULL)
      ORDER BY release
    `)
      .all(tool)
      .map(({ release }) => String(release));
  }

  clearCapture(row: AssignmentRecord): void {
    row.capture = false;
    row.corrections = [];
    row.teacher_view = null;
    row.last_view = null;
    this.db
      .prepare(
        "UPDATE specialist_assignment_steps SET sealed_pair = NULL WHERE assignment_id = ?",
      )
      .run(row.id);
    this.db
      .prepare(`
      UPDATE specialist_assignment_effects SET data = json_set(data, '$.teacher_pair', NULL)
      WHERE assignment_id = ?
    `)
      .run(row.id);
  }

  purge(scope: {
    tool?: string;
    assignment?: string;
    workspace?: string;
    expiredAt?: number;
  }): void {
    const bindings: (string | number)[] = [];
    const clauses = [];
    if (scope.tool !== undefined) {
      clauses.push("json_extract(data, '$.tool') = ?");
      bindings.push(scope.tool);
    }
    if (scope.assignment !== undefined) {
      clauses.push("id = ?");
      bindings.push(scope.assignment);
    }
    if (scope.workspace !== undefined) {
      clauses.push("json_extract(data, '$.workspace') = ?");
      bindings.push(scope.workspace);
    }
    if (scope.expiredAt !== undefined) {
      clauses.push(
        "json_extract(data, '$.capture') = 1 AND json_extract(data, '$.capture_expires') <= ?",
      );
      bindings.push(scope.expiredAt);
    }
    const entries = this.db
      .prepare(
        `SELECT data FROM specialist_assignments WHERE ${clauses.join(" AND ")}`,
      )
      .all(...bindings);
    for (const { data } of entries) {
      const row = JSON.parse(String(data)) as AssignmentRecord;
      this.clearCapture(row);
      if (
        scope.expiredAt === undefined ||
        row.state === "completed" ||
        row.state === "cancelled"
      ) {
        row.private_view = null;
        row.last_feedback = null;
        row.last_observation = null;
        row.last_view = null;
      }
      this.db
        .prepare(`
        UPDATE specialist_assignment_effects SET data = json_set(data, '$.arguments_sealed', NULL)
        WHERE assignment_id = ? AND json_extract(data, '$.state') IN ('committed', 'confirmed_absent')
      `)
        .run(row.id);
      this.put(row);
    }
  }

  private read<T>(query: string, ...bindings: string[]): T | undefined {
    const row = this.db.prepare(query).get(...bindings);
    return row === undefined ? undefined : (JSON.parse(String(row.data)) as T);
  }
}
