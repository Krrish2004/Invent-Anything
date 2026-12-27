import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { digestCanonicalValue as digest } from "../../domain/canonicalDigest.js";
import { LearningStore, type LearningPayloadCodec } from "./LearningStore.js";
import {
  checkGrant,
  grantSchema,
  sessionSchema,
  scopeIdentity,
  type Grant,
  type HostSession,
} from "./Policy.js";

export type Registration = {
  grant: Grant;
  compat: string;
  zero: string;
  epoch: number;
};
export class Coordinator {
  readonly learning: LearningStore;
  constructor(
    readonly db: DatabaseSync,
    readonly codec: LearningPayloadCodec,
  ) {
    db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS specialist_registry(id TEXT PRIMARY KEY,epoch INTEGER NOT NULL,entry TEXT NOT NULL,disabled INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS specialist_sessions(key TEXT PRIMARY KEY,tool TEXT NOT NULL,epoch INTEGER NOT NULL,expires INTEGER NOT NULL,session TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS specialist_cleanup(tool TEXT,release TEXT,PRIMARY KEY(tool,release));
 CREATE TABLE IF NOT EXISTS specialist_metrics(tool TEXT,event TEXT,day INTEGER,count INTEGER DEFAULT 0,PRIMARY KEY(tool,event,day));
 CREATE TABLE IF NOT EXISTS specialist_staging(tool TEXT,compat TEXT,PRIMARY KEY(tool,compat));
 CREATE TABLE IF NOT EXISTS specialist_completed(id TEXT PRIMARY KEY,tool TEXT,recorded INTEGER,created INTEGER);
 `);
    this.learning = new LearningStore(db, codec);
  }
  atomic<T>(fn: () => T): T {
    this.db.exec("SAVEPOINT coordinator");
    try {
      const value = fn();
      this.db.exec("RELEASE coordinator");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK TO coordinator; RELEASE coordinator");
      throw e;
    }
  }
  registrations() {
    return this.db
      .prepare(
        "SELECT id FROM specialist_registry WHERE disabled=0 ORDER BY id",
      )
      .all()
      .map((r) => String(r.id));
  }
  registration(id: string): Registration {
    const r = this.db
      .prepare("SELECT * FROM specialist_registry WHERE id=? AND disabled=0")
      .get(id);
    if (!r) throw new Error("Registration is missing or disabled.");
    const { grant, compat, zero } = this.codec.open(String(r.entry)) as Omit<
      Registration,
      "epoch"
    >;
    return {
      grant: grantSchema.parse(grant),
      compat,
      zero,
      epoch: Number(r.epoch),
    };
  }
  enroll(grant: Grant, compat: string, zero: string) {
    checkGrant(grant);
    if (
      this.db
        .prepare("SELECT id FROM specialist_registry WHERE id=?")
        .get(grant.id)
    )
      throw new Error("Registration UUID already exists.");
    for (const other of this.registrations()) {
      const old = this.registration(other).grant;
      if (
        old.name === grant.name &&
        old.scope.some((path) => grant.scope.includes(path))
      )
        throw new Error("Tool already registered in this scope.");
    }
    this.atomic(() => {
      this.learning.enroll(grant.id, compat, zero, grant.threshold);
      this.db
        .prepare(
          "INSERT INTO specialist_registry(id,entry,epoch) VALUES(?,?,1)",
        )
        .run(grant.id, this.codec.seal({ grant, compat, zero }));
    });
  }
  connect(session: HostSession, root: string) {
    const { grant, epoch } = this.registration(session.registration);
    checkGrant(grant);
    if (
      !grant.scope.includes(session.workspace) ||
      session.expires_at > grant.expires_at ||
      session.expires_at <= Date.now()
    )
      throw new Error("Session is outside the authorized time or workspace.");
    const scope = scopeIdentity(session.workspace);
    const secret = randomBytes(32).toString("hex");
    const key = digest(secret);
    const dir = join(root, "sessions");
    mkdirSync(dir, { mode: 0o700, recursive: true });
    const file = join(dir, key + ".json");
    writeFileSync(
      file,
      JSON.stringify({ socket: join(root, "ia.sock"), secret }),
      { flag: "wx", mode: 0o600 },
    );
    try {
      this.db
        .prepare("INSERT INTO specialist_sessions VALUES(?,?,?,?,?)")
        .run(
          key,
          grant.id,
          epoch,
          session.expires_at,
          this.codec.seal({ session, scope }),
        );
    } catch (e) {
      unlinkSync(file);
      throw e;
    }
    return { session_file: file, expires_at: session.expires_at };
  }
  authenticate(secret: string) {
    const row = this.db
      .prepare("SELECT * FROM specialist_sessions WHERE key=? AND expires>?")
      .get(digest(secret), Date.now());
    if (!row) throw new Error("A current specialist host binding is required.");
    const { session, scope } = this.codec.open(String(row.session)) as {
      session: HostSession;
      scope: string;
    };
    sessionSchema.parse(session);
    const reg = this.registration(session.registration);
    if (
      row.epoch !== reg.epoch ||
      row.tool !== reg.grant.id ||
      session.expires_at <= Date.now() ||
      scopeIdentity(session.workspace) !== scope ||
      !reg.grant.scope.includes(session.workspace)
    )
      throw new Error("Host authority or workspace changed.");
    checkGrant(reg.grant);
    return {
      ...reg,
      session,
      binding: digest([
        session.connector,
        session.conversation,
        scope,
        session.registration,
      ]),
    };
  }
  metric(tool: string, event: string) {
    this.db
      .prepare(
        "INSERT INTO specialist_metrics VALUES(?,?,?,1) ON CONFLICT(tool,event,day) DO UPDATE SET count=count+1",
      )
      .run(tool, event, Math.floor(Date.now() / 86400000));
  }
  report(id: string) {
    return {
      ...this.learning.status(id),
      metrics: this.db
        .prepare(
          "SELECT event,SUM(count) AS total FROM specialist_metrics WHERE tool=? GROUP BY event",
        )
        .all(id),
      cleanup_pending: this.db
        .prepare("SELECT count(*) AS n FROM specialist_cleanup WHERE tool=?")
        .get(id)?.n,
    };
  }
  revoke(id: string, assignment?: string) {
    return this.atomic(() => {
      const releases = this.learning.revoke(id, assignment);
      const add = this.db.prepare(
        "INSERT OR IGNORE INTO specialist_cleanup VALUES(?,?)",
      );
      for (const release of releases) add.run(id, release);
      this.db
        .prepare(
          "UPDATE specialist_registry SET epoch=epoch+1,disabled=? WHERE id=?",
        )
        .run(assignment === undefined ? 1 : 0, id);
      this.db.prepare("DELETE FROM specialist_sessions WHERE tool=?").run(id);
      return {
        quarantined: releases.length,
        disabled: assignment === undefined,
      };
    });
  }
  expire() {
    const now = Date.now();
    this.learning.expire(now);
    this.db
      .prepare("DELETE FROM specialist_metrics WHERE day<?")
      .run(Math.floor(now / 86400000) - 29);
    this.db
      .prepare("DELETE FROM specialist_sessions WHERE expires<=?")
      .run(now);
    for (const id of this.registrations())
      if (this.registration(id).grant.expires_at <= now) this.revoke(id);
  }
}
