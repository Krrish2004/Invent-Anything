import { randomUUID } from "node:crypto";
import {
  CORRECTIONS,
  identity,
  LINEAGE,
  lists,
  releaseDigest,
  safeTime,
  thresholdValue,
  type Correction,
  type Demo,
  type Tool,
} from "./LearningDatabase.js";
import { LearningQueue } from "./LearningQueue.js";
export type { LearningPayloadCodec } from "./LearningDatabase.js";
export type { LearningBatch } from "./LearningQueue.js";

const GEPA_LEASE = 5 * 60 * 1000;
export interface LearningGepaJob {
  id: string;
  parent: string;
  expectedGeneration: number;
  category: Correction;
  examples: unknown[];
  assignments: string[];
}

export interface LearningStatus {
  release: string;
  trained: number;
  threshold: number;
  eligible: boolean;
  generation: number;
  queued: number;
  reserved: number;
  pending: number;
  active: boolean;
  failures: number;
  nextRetryAt: number | null;
  pauseReason: string | null;
  expired: number;
  excluded: number;
  revoked: number;
  quarantined: number;
  gepaPending: number;
}

interface GepaRow {
  interval_head: string;
  job_id: string | null;
  parent: string | null;
  generation: number | null;
  examples: string | null;
  due_at: number | null;
}

/** The caller authenticates grants and supplies a protected codec for real payloads. */
export class LearningStore extends LearningQueue {
  enroll(
    tool: string,
    compat: string,
    initial: string,
    threshold: number,
  ): void {
    identity(tool, "tool registration");
    identity(compat, "tool compatibility");
    releaseDigest(initial);
    thresholdValue(threshold);
    this.atomic(() => {
      const previous = this.get<Tool>(
        "SELECT * FROM learning_tools WHERE tool = ?",
        tool,
      );
      if (previous?.compat === compat) {
        if (previous.zero_release !== initial)
          throw new Error(
            "The registered compatibility already has a different zero release.",
          );
        return;
      }
      if (previous === undefined) {
        this.run(
          "INSERT INTO learning_tools (tool, compat, zero_release, head, threshold) VALUES (?, ?, ?, ?, ?)",
          tool,
          compat,
          initial,
          initial,
          threshold,
        );
      } else {
        this.cancelJobs(tool);
        this.run(
          "UPDATE learning_tools SET compat = ?, zero_release = ?, head = ?, threshold = ?, generation = generation + 1, pause_reason = NULL WHERE tool = ?",
          compat,
          initial,
          initial,
          threshold,
          tool,
        );
      }
      this.run(
        "INSERT INTO learning_releases (tool, id, compat, batches, state) VALUES (?, ?, ?, 0, 'clean')",
        tool,
        initial,
        compat,
      );
    });
  }

  setThreshold(tool: string, threshold: number): void {
    thresholdValue(threshold);
    this.tool(tool);
    this.run(
      "UPDATE learning_tools SET threshold = ? WHERE tool = ?",
      threshold,
      tool,
    );
  }

  status(tool: string, now = Date.now()): LearningStatus {
    safeTime(now);
    return this.atomic(() => {
      const registration = this.tool(tool);
      const trained = this.trainedCount(registration);
      const batch = this.firstBatch(tool);
      const { expired, revoked, excluded } = this.get<{
        expired: number;
        excluded: number;
        revoked: number;
      }>(
        `SELECT count(*) FILTER (WHERE revoked = 0 AND excluded = 0 AND (payload IS NULL OR expires_at <= ?)) AS expired,
         count(*) FILTER (WHERE revoked = 1) AS revoked,
         count(*) FILTER (WHERE revoked = 0 AND excluded = 1) AS excluded FROM learning_demos WHERE tool = ?`,
        now,
        tool,
      )!;
      const reserved = this.count(
        `SELECT count(*) AS n FROM learning_reservations r JOIN learning_demos d USING (tool, assignment)
         WHERE r.tool = ? AND d.payload IS NOT NULL AND d.expires_at > ?`,
        tool,
        now,
      );
      const pending = this.available(registration, now);
      return {
        release: registration.head,
        trained,
        threshold: registration.threshold,
        eligible: trained >= registration.threshold,
        generation: registration.generation,
        queued: this.count(
          "SELECT count(*) AS n FROM learning_batches WHERE tool = ?",
          tool,
        ),
        reserved,
        pending,
        active: batch?.state === "active" && batch.due_at > now,
        failures:
          batch === undefined
            ? 0
            : batch.state === "active"
              ? batch.attempts - 1
              : batch.attempts,
        nextRetryAt: batch?.state === "retry" ? batch.due_at : null,
        pauseReason: registration.pause_reason,
        expired,
        excluded,
        revoked,
        quarantined: this.count(
          "SELECT count(*) AS n FROM learning_releases WHERE tool = ? AND state = 'quarantined'",
          tool,
        ),
        gepaPending: this.count(
          "SELECT count(*) AS n FROM learning_gepa WHERE tool = ? AND state != 'closed'",
          tool,
        ),
      };
    });
  }

  provenance(
    tool: string,
    release: string,
  ): {
    release: string;
    parent: string | null;
    assignments: string[];
    replayAssignments: string[];
    gepaAssignments: string[];
    quarantined: boolean;
  } {
    const selected = this.release(tool, release);
    const rows = this.all<{ assignment: string; kind: string }>(
      `${LINEAGE} SELECT DISTINCT i.assignment, i.kind FROM lineage
       JOIN learning_release_inputs i ON i.release = lineage.id AND i.tool = ?1
       ORDER BY i.assignment`,
      { 1: tool, 2: release },
    );
    return {
      release,
      parent: selected.parent,
      assignments: rows
        .filter((row) => row.kind === "new")
        .map((row) => row.assignment),
      replayAssignments: rows
        .filter((row) => row.kind === "replay")
        .map((row) => row.assignment),
      gepaAssignments: rows
        .filter((row) => row.kind === "gepa")
        .map((row) => row.assignment),
      quarantined: selected.state === "quarantined",
    };
  }

  knownRelease(tool: string, release: string): boolean {
    return (
      this.get(
        "SELECT 1 FROM learning_releases WHERE tool = ? AND id = ?",
        tool,
        release,
      ) !== undefined
    );
  }

  isUsable(tool: string, release: string): boolean {
    return (
      this.get(
        `SELECT 1 FROM learning_releases r JOIN learning_tools t ON r.tool = t.tool AND r.compat = t.compat
       WHERE r.tool = ? AND r.id = ? AND r.state = 'clean'`,
        tool,
        release,
      ) !== undefined
    );
  }

  discardable(tool: string, pins: readonly string[]): string[] {
    return this.atomic(() => {
      const registration = this.tool(tool);
      const retained = new Set([
        ...pins,
        ...this.all<{ id: string }>(
          `${LINEAGE}
           SELECT r.id FROM lineage JOIN learning_releases r ON r.tool = ?1 AND r.id = lineage.id
           WHERE r.state = 'clean' ORDER BY lineage.distance LIMIT 3`,
          { 1: tool, 2: registration.head },
        ).map((row) => row.id),
      ]);
      return this.all<{ id: string }>(
        `SELECT r.id FROM learning_releases r
         WHERE r.tool = ? AND r.parent IS NOT NULL AND r.state = 'clean'
         AND NOT EXISTS (
           SELECT 1 FROM learning_batches b WHERE b.tool = r.tool AND b.parent = r.id AND b.state IN ('active', 'retry')
         )
         AND NOT EXISTS (
           SELECT 1 FROM learning_gepa g WHERE g.tool = r.tool AND g.parent = r.id AND g.state = 'active'
         )
         ORDER BY r.id`,
        tool,
      )
        .map((row) => row.id)
        .filter((id) => !retained.has(id));
    });
  }

  markDiscarded(
    tool: string,
    releases: readonly string[],
    pins: readonly string[],
  ): void {
    this.atomic(() => {
      const discardable = new Set(this.discardable(tool, pins));
      for (const release of releases) {
        if (!discardable.has(release))
          throw new Error(
            "The release retention plan is stale or the release is pinned.",
          );
        this.run(
          "UPDATE learning_releases SET state = 'discarded' WHERE tool = ? AND id = ?",
          tool,
          release,
        );
      }
    });
  }

  rollback(tool: string, release: string): void {
    releaseDigest(release);
    this.atomic(() => {
      const registration = this.tool(tool);
      if (registration.head === release) return;
      const target = this.release(tool, release);
      const ancestry = this.lineage(registration);
      const index = ancestry.indexOf(release);
      if (
        target.compat !== registration.compat ||
        target.state !== "clean" ||
        index < 1
      )
        throw new Error(
          "Rollback requires a clean compatible ancestor of the current head.",
        );
      this.cancelJobs(tool);
      this.invalidate(tool, ancestry.slice(0, index));
      this.run(
        "UPDATE learning_tools SET head = ?, generation = generation + 1, pause_reason = 'rolled_back' WHERE tool = ?",
        release,
        tool,
      );
    });
  }

  revoke(tool: string, assignment?: string, now = Date.now()): string[] {
    safeTime(now);
    return this.atomic(() => {
      const registration = this.tool(tool);
      if (
        assignment !== undefined &&
        !this.get(
          "SELECT 1 FROM learning_demos WHERE tool = ? AND assignment = ?",
          tool,
          assignment,
        )
      )
        throw new Error("Unknown demonstration for this registration.");
      const matches =
        assignment === undefined
          ? this.all<{ id: string }>(
              "SELECT id FROM learning_releases WHERE tool = ? AND parent IS NOT NULL ORDER BY id",
              tool,
            )
          : this.all<{ id: string }>(
              `WITH RECURSIVE affected(id) AS (
             SELECT release FROM learning_release_inputs WHERE tool = ?1 AND assignment = ?2
             UNION SELECT r.id FROM learning_releases r JOIN affected a ON a.id = r.parent WHERE r.tool = ?1
           )
           SELECT a.id FROM affected a JOIN learning_releases r ON r.tool = ?1 AND r.id = a.id
           ORDER BY a.id`,
              { 1: tool, 2: assignment },
            );
      if (assignment === undefined)
        this.run(
          "UPDATE learning_demos SET revoked = 1, payload = NULL, metadata = NULL WHERE tool = ?",
          tool,
        );
      else
        this.run(
          "UPDATE learning_demos SET revoked = 1, payload = NULL, metadata = NULL WHERE tool = ? AND assignment = ?",
          tool,
          assignment,
        );
      const invalidated = matches.map((row) => row.id);
      this.invalidate(tool, invalidated);
      const head = this.lineage(registration).find(
        (id) => this.release(tool, id).state === "clean",
      );
      if (head === undefined)
        throw new Error("No clean learning fallback is available.");
      this.cancelJobs(tool);
      this.run(
        "UPDATE learning_tools SET head = ?, generation = generation + 1, pause_reason = ? WHERE tool = ?",
        head,
        assignment === undefined
          ? "consent_revoked"
          : registration.pause_reason,
        tool,
      );
      if (assignment !== undefined && registration.pause_reason === null)
        this.reserve({ ...registration, head }, now);
      return invalidated;
    });
  }

  nextGepa(tool: string, now = Date.now()): LearningGepaJob | null {
    safeTime(now);
    return this.atomic(() => {
      const registration = this.tool(tool);
      this.expireTool(registration, now);
      if (registration.pause_reason === "consent_revoked") return null;
      this.run(
        "UPDATE learning_gepa SET state = 'closed' WHERE tool = ? AND state = 'active' AND due_at <= ?",
        tool,
        now,
      );
      if (
        this.get(
          "SELECT 1 FROM learning_gepa WHERE tool = ? AND state = 'active'",
          tool,
        )
      )
        return null;
      const lineage = new Set(this.lineage(registration));
      const waiting = this.all<GepaRow>(
        "SELECT * FROM learning_gepa WHERE tool = ? AND state = 'waiting' ORDER BY seq",
        tool,
      );
      for (const interval of waiting) {
        const demonstrations = lineage.has(interval.interval_head)
          ? this.intervalExamples(tool, interval.interval_head, now)
          : [];
        const qualified = CORRECTIONS.map((category) => ({
          category,
          count: demonstrations.filter((row) =>
            this.metadata(row).corrections.includes(category),
          ).length,
        })).sort((left, right) => right.count - left.count)[0]!;
        if (qualified.count < 3) {
          this.closeGepa(tool, interval.interval_head);
          continue;
        }
        const matching = demonstrations.filter((row) =>
          this.metadata(row).corrections.includes(qualified.category),
        );
        const selected = [
          ...matching,
          ...demonstrations.filter((row) => !matching.includes(row)),
        ].slice(0, 20);
        const assignments = selected.map((row) => row.assignment);
        const id = randomUUID();
        this.run(
          `UPDATE learning_gepa SET state = 'active', job_id = ?, parent = ?, generation = ?,
           category = ?, examples = ?, due_at = ? WHERE tool = ? AND interval_head = ?`,
          id,
          registration.head,
          registration.generation,
          qualified.category,
          JSON.stringify(assignments),
          now + GEPA_LEASE,
          tool,
          interval.interval_head,
        );
        return {
          id,
          parent: registration.head,
          expectedGeneration: registration.generation,
          category: qualified.category,
          assignments,
          examples: selected.map((row) => this.codec.open(row.payload)),
        };
      }
      return null;
    });
  }

  completeGepa(
    tool: string,
    jobId: string,
    release?: string,
    now = Date.now(),
  ): void {
    safeTime(now);
    this.atomic(() => {
      const registration = this.tool(tool);
      const job = this.get<GepaRow>(
        "SELECT * FROM learning_gepa WHERE tool = ? AND job_id = ? AND state = 'active'",
        tool,
        jobId,
      );
      if (job === undefined)
        throw new Error("The GEPA job is no longer active.");
      if (release !== undefined) {
        releaseDigest(release);
        this.requireCurrentJob(registration, job, now);
        const batch = this.firstBatch(tool);
        if (batch?.state === "active" || batch?.state === "retry")
          throw new Error(
            "Training has priority over this instruction proposal.",
          );
        const assignments = lists(job.examples);
        this.readDemos(tool, assignments, now);
        const parent = this.release(tool, registration.head);
        this.addRelease(
          registration,
          release,
          parent.batches,
          assignments.map((assignment) => ({
            assignment,
            kind: "gepa" as const,
          })),
        );
      }
      this.closeGepa(tool, job.interval_head);
    });
  }

  private intervalExamples(tool: string, head: string, now: number): Demo[] {
    return this.all<Demo>(
      `${LINEAGE}
       SELECT d.assignment, d.payload, d.metadata FROM learning_release_inputs i
       JOIN learning_demos d USING (tool, assignment) WHERE i.tool = ?1 AND i.kind = 'new'
         AND i.release IN (
           SELECT lineage.id FROM lineage JOIN learning_release_inputs x ON x.tool = ?1 AND x.release = lineage.id
           WHERE x.kind = 'new' GROUP BY lineage.id ORDER BY min(lineage.distance) LIMIT 5
         ) AND d.payload IS NOT NULL AND d.revoked = 0 AND d.expires_at > ?3
       ORDER BY d.assignment`,
      { 1: tool, 2: head, 3: now },
    );
  }
}
