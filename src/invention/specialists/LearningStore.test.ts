import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LearningStore } from "./LearningStore.js";

const tool = "fixture-tool";
const time = 1_000_000;
const zero = "0".repeat(64);
const release = (index: number) => index.toString(16).padStart(64, "0");
const assignment = (index: number) =>
  `fixture-${index.toString().padStart(3, "0")}`;
const demo = (index: number, correction = false) => ({
  steps: [`fixture state ${index}`],
  operations: [index === 2 ? "rare" : "common"],
  corrections: correction ? ["missed_check"] : [],
});

let db: DatabaseSync;
let store: LearningStore;

beforeEach(() => {
  db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true });
  store = new LearningStore(db);
  store.enroll(tool, "fixture-compat", zero, 100);
});
afterEach(() => db.close());

const add = (
  start: number,
  length: number,
  options: { expiresAt?: number; corrections?: number } = {},
) => {
  for (let index = start; index < start + length; index++)
    store.record(
      tool,
      assignment(index),
      demo(index, index < (options.corrections ?? 0)),
      time,
      options,
    );
};

describe("learning queue", () => {
  it("reserves each assignment once in ordered tens while arrivals continue", () => {
    add(0, 9);
    expect(store.next(tool, time)).toBeNull();
    add(9, 1);
    add(9, 1);
    const first = store.next(tool, time)!;
    expect(first.assignments).toEqual(
      Array.from({ length: 10 }, (_, index) => assignment(index)),
    );
    expect(first.replay).toEqual([]);
    add(10, 27);
    expect(store.next(tool, time)).toBeNull();
    expect(store.status(tool, time)).toMatchObject({
      trained: 0,
      queued: 3,
      reserved: 30,
      pending: 7,
      active: true,
    });
    const secondConnection = new LearningStore(db);
    secondConnection.install(tool, first.id, release(1), time);
    const second = store.next(tool, time, { replay: true })!;
    expect(second.parent).toBe(release(1));
    expect(second.replayAssignments[0]).toBe(assignment(2));
    expect(second.replayAssignments).toHaveLength(10);
    store.install(tool, second.id, release(2), time);
    expect(store.status(tool, time)).toMatchObject({
      trained: 20,
      queued: 1,
      reserved: 10,
      pending: 7,
    });
    expect(store.provenance(tool, release(2)).replayAssignments).toHaveLength(
      10,
    );
  });

  it("waits for installed membership and fences failed attempts before the threshold", () => {
    add(0, 100);
    for (let index = 1; index <= 9; index++) {
      const job = store.next(tool, time)!;
      store.install(tool, job.id, release(index), time);
    }
    const failed = store.next(tool, time)!;
    store.fail(tool, failed.id, "trainer fixture", time);
    expect(store.next(tool, time + 59_999)).toBeNull();
    expect(store.status(tool, time)).toMatchObject({
      trained: 90,
      eligible: false,
      failures: 1,
    });
    const retry = store.next(tool, time + 60_000)!;
    expect(retry.id).not.toBe(failed.id);
    expect(retry.batchId).toBe(failed.batchId);
    expect(retry.assignments).toEqual(failed.assignments);
    expect(() =>
      store.install(tool, failed.id, release(10), time + 60_000),
    ).toThrow("no longer active");
    store.install(tool, retry.id, release(10), time + 60_000);
    expect(store.status(tool, time)).toMatchObject({
      trained: 100,
      eligible: true,
    });
    store.rollback(tool, release(9));
    expect(store.status(tool, time)).toMatchObject({
      trained: 90,
      eligible: false,
      pauseReason: "rolled_back",
    });
    expect(store.next(tool, time)).toBeNull();
    expect(() => store.rollback(tool, release(10))).toThrow(
      "clean compatible ancestor",
    );
  });

  it("bounds retries, retains queue order and resumes explicitly", () => {
    add(0, 20);
    const start = store.next(tool, time)!;
    store.fail(tool, start.id, "first", time);
    const second = store.next(tool, time + 60_000)!;
    store.fail(tool, second.id, "second", time + 60_000);
    expect(store.next(tool, time + 359_999)).toBeNull();
    const third = store.next(tool, time + 360_000)!;
    store.fail(tool, third.id, "third", time + 360_000);
    expect(store.status(tool, time)).toMatchObject({
      failures: 3,
      pauseReason: "training_retries_exhausted",
    });
    expect(store.next(tool, time + 1_000_000)).toBeNull();
    store.resume(tool, time + 360_000);
    const resumed = store.next(tool, time + 360_000)!;
    expect(resumed.attempt).toBe(1);
    expect(resumed.assignments).toEqual(start.assignments);
  });
});

describe("learning retention and authority", () => {
  it("clears expired raw rows while retaining installed credit and withdraws derived releases", () => {
    add(0, 10, { expiresAt: time + 100 });
    const first = store.next(tool, time)!;
    store.install(tool, first.id, release(1), time);
    add(10, 10);
    expect(store.expire(time + 100)).toBe(10);
    expect(store.status(tool, time + 100)).toMatchObject({
      trained: 10,
      expired: 10,
    });
    const second = store.next(tool, time + 100, { replay: true })!;
    expect(second.replay).toEqual([]);
    store.install(tool, second.id, release(2), time + 100);
    add(20, 10);
    const inFlight = store.next(tool, time + 100)!;
    expect(store.revoke(tool, assignment(0), time + 100)).toEqual([
      release(1),
      release(2),
    ]);
    expect(store.status(tool, time + 100)).toMatchObject({
      release: zero,
      trained: 0,
      revoked: 1,
      quarantined: 2,
    });
    expect(() =>
      store.install(tool, inFlight.id, release(3), time + 100),
    ).toThrow("no longer active");
    const repacked = store.next(tool, time + 100)!;
    expect(repacked.assignments[0]).toBe(assignment(10));
  });

  it("protects payload and metadata through the codec and participates in coordinator transactions", () => {
    const sealed: unknown[] = [];
    const protectedStore = new LearningStore(db, {
      seal(value) {
        return String(sealed.push(value) - 1);
      },
      open(value) {
        return sealed[Number(value)];
      },
    });
    db.exec("BEGIN IMMEDIATE");
    for (let index = 0; index < 10; index++)
      protectedStore.record(tool, assignment(index), demo(index), time);
    expect(protectedStore.next(tool, time)!.examples[0]).toEqual(demo(0));
    expect(
      db
        .prepare(
          "SELECT payload, metadata FROM learning_demos ORDER BY seq LIMIT 1",
        )
        .get(),
    ).toEqual({ payload: "0", metadata: "1" });
    db.exec("ROLLBACK");
    expect(protectedStore.status(tool, time)).toMatchObject({
      queued: 0,
      reserved: 0,
      trained: 0,
    });
  });

  it("requires three distinct corrections after five batches and preserves count on reflection", () => {
    add(0, 50, { corrections: 3 });
    for (let index = 1; index <= 5; index++) {
      const job = store.next(tool, time)!;
      store.install(tool, job.id, release(index), time);
      if (index < 5) expect(store.nextGepa(tool, time)).toBeNull();
    }
    const job = store.nextGepa(tool, time)!;
    expect(job).toMatchObject({ category: "missed_check", parent: release(5) });
    expect(job.assignments.slice(0, 3)).toEqual([
      assignment(0),
      assignment(1),
      assignment(2),
    ]);
    expect(job.examples).toHaveLength(20);
    expect(store.nextGepa(tool, time)).toBeNull();
    store.completeGepa(tool, job.id, release(6), time);
    expect(store.status(tool, time)).toMatchObject({
      trained: 50,
      release: release(6),
    });
    expect(store.provenance(tool, release(6)).gepaAssignments).toEqual(
      job.assignments,
    );
    expect(store.nextGepa(tool, time)).toBeNull();
  });

  it("starts a fresh lineage for changed compatibility without moving existing credit", () => {
    add(0, 10);
    const job = store.next(tool, time)!;
    store.install(tool, job.id, release(1), time);
    store.enroll(tool, "new-compat", release(2), 25);
    expect(store.status(tool, time)).toMatchObject({
      release: release(2),
      threshold: 25,
      trained: 0,
      eligible: false,
    });
    expect(() => store.rollback(tool, release(1))).toThrow(
      "clean compatible ancestor",
    );
    expect(store.next(tool, time)).toBeNull();
    add(10, 30);
    for (let index = 3; index <= 5; index++) {
      const candidate = store.next(tool, time)!;
      store.install(tool, candidate.id, release(index), time);
      expect(store.status(tool, time).eligible).toBe(index === 5);
    }
  });
});

describe("learning cleanup and fencing", () => {
  it("keeps current, recent and pinned releases, and falls back past pruned artifacts", () => {
    add(0, 50);
    for (let index = 1; index <= 5; index++) {
      const job = store.next(tool, time)!;
      store.install(tool, job.id, release(index), time);
    }
    expect(store.discardable(tool, [release(2)])).toEqual([release(1)]);
    expect(() => store.markDiscarded(tool, [release(2)], [release(2)])).toThrow(
      "retention plan",
    );
    store.markDiscarded(tool, store.discardable(tool, []), []);
    expect(store.isUsable(tool, release(1))).toBe(false);
    expect(store.isUsable(tool, release(3))).toBe(true);
    expect(store.isUsable(tool, zero)).toBe(true);
    expect(() => store.rollback(tool, release(2))).toThrow(
      "clean compatible ancestor",
    );
    expect(store.revoke(tool, assignment(20), time)).toEqual([
      release(3),
      release(4),
      release(5),
    ]);
    expect(store.status(tool, time)).toMatchObject({
      release: zero,
      trained: 0,
    });
  });

  it("repacks expired reserved rows without fencing a valid earlier active batch", () => {
    add(0, 10);
    add(10, 10, { expiresAt: time + 100 });
    add(20, 10);
    const valid = store.next(tool, time)!;
    expect(store.expire(time + 100)).toBe(10);
    store.install(tool, valid.id, release(1), time + 100);
    const repacked = store.next(tool, time + 100)!;
    expect(repacked.assignments[0]).toBe(assignment(20));
  });

  it("fences expired training attempts and recovers an identical reservation", () => {
    add(0, 10);
    const abandoned = store.next(tool, time)!;
    const expiredAt = time + 31 * 60_000;
    expect(() =>
      store.install(tool, abandoned.id, release(1), expiredAt),
    ).toThrow("lease");
    expect(store.next(tool, expiredAt)).toBeNull();
    const replacement = store.next(tool, expiredAt + 60_000)!;
    expect(replacement.batchId).toBe(abandoned.batchId);
    expect(replacement.assignments).toEqual(abandoned.assignments);
    expect(replacement.id).not.toBe(abandoned.id);
  });

  it("closes a GEPA interval with two matching assignments and does not repeat it", () => {
    add(0, 50, { corrections: 2 });
    for (let index = 1; index <= 5; index++) {
      const job = store.next(tool, time)!;
      store.install(tool, job.id, release(index), time);
    }
    expect(store.status(tool, time).gepaPending).toBe(1);
    expect(store.nextGepa(tool, time)).toBeNull();
    expect(store.status(tool, time).gepaPending).toBe(0);
    expect(store.nextGepa(tool, time)).toBeNull();
  });
});

describe("oversized demonstration exclusion", () => {
  it("replaces an excluded reservation with the next eligible assignment and fences its attempt", () => {
    add(0, 11);
    const job = store.next(tool, time)!;
    expect(() => store.exclude(tool, job.id, assignment(10), time)).toThrow(
      "does not belong",
    );
    store.exclude(tool, job.id, assignment(5), time);
    expect(() => store.install(tool, job.id, release(1), time)).toThrow(
      "no longer active",
    );
    const replacement = store.next(tool, time)!;
    expect(replacement.assignments).toEqual(
      job.assignments
        .filter((selected) => selected !== assignment(5))
        .concat(assignment(10)),
    );
    expect(store.status(tool, time)).toMatchObject({
      excluded: 1,
      expired: 0,
      revoked: 0,
      trained: 0,
    });
  });

  it("drops a replay example without removing previously installed membership", () => {
    add(0, 20);
    const initial = store.next(tool, time)!;
    store.install(tool, initial.id, release(1), time);
    const active = store.next(tool, time, { replay: true })!;
    expect(active.replayAssignments).toContain(assignment(2));
    store.exclude(tool, active.id, assignment(2), time);
    expect(store.knownRelease(tool, release(1))).toBe(true);
    expect(store.knownRelease(tool, release(2))).toBe(false);
    expect(store.status(tool, time)).toMatchObject({
      excluded: 1,
      trained: 10,
      release: release(1),
    });
    const replacement = store.next(tool, time, { replay: true })!;
    expect(replacement.assignments).toEqual(active.assignments);
    expect(replacement.replayAssignments).not.toContain(assignment(2));
    expect(replacement.replayAssignments).toHaveLength(9);
  });
});
