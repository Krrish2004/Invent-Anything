import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import {
  activeRunOf,
  ownerAgent,
  type ActiveRun,
  type ProcessOwner,
} from "../../domain/invention/inventionRunOwners.js";
import { err, ok } from "../../domain/result.js";
import { dropDeadClaims, recoverInterrupted } from "./InventionActiveRuns.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

type Context = Parameters<typeof recoverInterrupted>[0];
type Port =
  | "read"
  | "alive"
  | "end"
  | "clear"
  | "append"
  | "claims"
  | "write"
  | "lock";

const WS = "/work/space";
const AT = "2026-11-27T10:00:00.000Z";
const now = () => new Date(AT);
const LIVE = { pid: 100, started: "5" };
const DEAD = { pid: 200, started: "6" };
const refusal = () =>
  err(new AnalysisInputError("test", { userMessage: "The lock is held." }));
const record = (id: number, owner: ProcessOwner, last: string): ActiveRun =>
  activeRunOf(`0000000${id}`, ["node", "run.mjs", last], owner, AT);
const claim = (node_id: string, agent: string): InventionClaim => ({
  node_id,
  agent,
  claimed_at: AT,
  expires_at: "2026-11-27T11:00:00.000Z",
});
const RUNS = [
  record(1, DEAD, `${WS}/.ia/briefs/1.1.md`),
  record(2, DEAD, `${WS}/.ia/briefs/plan-1.2.md`),
  record(3, DEAD, "test"),
  record(4, LIVE, `${WS}/.ia/briefs/1.3.md`),
];
const CLAIMS = [
  claim("1.1", ownerAgent(DEAD, 1)),
  claim("1.2", ownerAgent(LIVE, 1)),
  claim("1.3", "Krrish"),
  claim("1.4", "ia-dispatch-1"),
  claim("1.5", ownerAgent(DEAD, 2)),
];

interface Options {
  readonly runs?: readonly ActiveRun[];
  readonly claims?: readonly InventionClaim[];
  /** The ports that throw. */
  readonly fail?: readonly Port[];
  /** The ports the fakes leave out. */
  readonly without?: readonly Port[];
}

/** Fake ports that keep what they were asked; the owner `DEAD` is the only dead one. */
const setup = (options: Options = {}) => {
  const seen = {
    asked: [] as number[],
    ended: [] as string[],
    cleared: [] as string[],
    batches: [] as InventionRunRow[][],
    written: [] as InventionClaim[][],
    locks: 0,
  };
  let claims = [...(options.claims ?? [])];
  const has = (port: Port) => options.without?.includes(port) !== true;
  const hit = (port: Port) => {
    if (options.fail?.includes(port) === true) throw new Error(port);
  };
  const probe = {
    ...(has("read") && {
      readActiveRuns: async () => {
        hit("read");
        const runs = options.runs ?? [];
        return ok(runs.filter((run) => !seen.cleared.includes(run.run_id)));
      },
    }),
    ...(has("alive") && {
      ownerAlive: async (owner: ProcessOwner) => {
        seen.asked.push(owner.pid);
        hit("alive");
        return owner.pid !== DEAD.pid;
      },
    }),
    ...(has("end") && {
      endRunProcesses: async (id: string) => {
        hit("end");
        seen.ended.push(id);
        return 2;
      },
    }),
    ...(has("clear") && {
      clearActiveRun: async (_ws: string, id: string) => {
        hit("clear");
        seen.cleared.push(id);
      },
    }),
  };
  const store = {
    readClaims: async () => {
      hit("claims");
      return ok(claims);
    },
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      hit("write");
      claims = [...next];
      seen.written.push(claims);
      return ok(null);
    },
    lock: async (_ws: string, _op: string, task: () => Promise<unknown>) => {
      seen.locks += 1;
      return options.fail?.includes("lock") === true ? refusal() : task();
    },
    ...(has("append") && {
      appendRunRows: async (_ws: string, rows: readonly InventionRunRow[]) => {
        hit("append");
        seen.batches.push([...rows]);
        return ok(null);
      },
    }),
  };
  const queue = new WorkspaceQueue();
  const context = { store, probe, queue } as unknown as Context;
  return { context, seen };
};

describe("recoverInterrupted", () => {
  it("ends, clears and journals the runs of a dead owner and leaves a live one", async () => {
    const { context, seen } = setup({ runs: RUNS });
    const note = await recoverInterrupted(context, WS, "test", now);
    expect(note).toBe(
      "IA recovered from an interrupted call: 3 run(s) were under way, 6 process(es) were ended, 0 claim(s) of a dead process were dropped.",
    );
    expect(seen.ended).toEqual(["00000001", "00000002", "00000003"]);
    expect(seen.cleared).toEqual(seen.ended);
    expect(seen.asked).toEqual([DEAD.pid, LIVE.pid]);
    expect(seen.batches).toHaveLength(1);
    expect(
      seen.batches[0]?.map((row) => [row.kind, row.node_id, row.at]),
    ).toEqual([
      ["builder", "1.1", AT],
      ["planner", "1.2", AT],
    ]);
    for (const row of seen.batches[0] ?? [])
      expect(row).toMatchObject({ operation: "recover", not_started: true });
  });

  it("drops the claims of a dead owner and keeps live and unowned ones", async () => {
    const { context, seen } = setup({ claims: CLAIMS });
    expect(await recoverInterrupted(context, WS, "plan_invention", now)).toBe(
      "IA recovered from an interrupted call: 0 run(s) were under way, 0 process(es) were ended, 2 claim(s) of a dead process were dropped.",
    );
    expect(seen.written).toEqual([[CLAIMS[1], CLAIMS[2], CLAIMS[3]]]);
    expect(seen.locks).toBe(1);
    expect(seen.batches).toEqual([]);
  });

  it("takes no lock and writes nothing when no owner is dead", async () => {
    const { context, seen } = setup({
      runs: RUNS.slice(3),
      claims: CLAIMS.slice(1, 4),
    });
    expect(await recoverInterrupted(context, WS, "test", now)).toBeUndefined();
    expect([seen.locks, seen.written, seen.cleared]).toEqual([0, [], []]);
  });

  it("does nothing without the record port or the owner port", async () => {
    for (const port of ["read", "alive"] as const) {
      const { context, seen } = setup({
        runs: RUNS,
        claims: CLAIMS,
        without: [port],
      });
      expect(await recoverInterrupted(context, WS, "test")).toBeUndefined();
      expect([seen.ended, seen.written, seen.locks]).toEqual([[], [], 0]);
    }
  });

  it("recovers the runs when the store keeps no journal", async () => {
    const { context, seen } = setup({ runs: RUNS, without: ["append"] });
    expect(await recoverInterrupted(context, WS, "test", now)).toContain(
      "3 run(s) were under way",
    );
    expect(seen.cleared).toHaveLength(3);
  });
});

describe("recoverInterrupted with a port that fails", () => {
  const all = { runs: RUNS, claims: CLAIMS };

  it("preserves claims when it cannot tell whether a run is pending", async () => {
    const { context, seen } = setup({ ...all, fail: ["read"] });
    expect(await recoverInterrupted(context, WS, "test", now)).toBeUndefined();
    expect(seen.ended).toEqual([]);
    expect(seen.written).toEqual([]);
  });

  it("retains a dead owner's claims until all its runs settle", async () => {
    const fail: Port[] = ["end"];
    const { context, seen } = setup({ ...all, fail });
    await recoverInterrupted(context, WS, "test", now);
    expect(await dropDeadClaims(context, WS, "dispatch_invention")).toBe(0);
    expect(seen.written).toEqual([]);
    fail.pop();
    expect(await recoverInterrupted(context, WS, "test", now)).toContain(
      "2 claim(s)",
    );
    expect(seen.cleared).toHaveLength(3);
    expect(seen.written).toHaveLength(1);
  });

  it("does not count recovery without both cleanup ports", async () => {
    for (const port of ["end", "clear"] as const) {
      const { context, seen } = setup({ ...all, without: [port] });
      expect(await recoverInterrupted(context, WS, "test")).toBeUndefined();
      expect([seen.ended, seen.written, seen.batches]).toEqual([[], [], []]);
    }
  });

  it("keeps pid-only records and claims even if the probe reports death", async () => {
    const owner = { ...DEAD, started: "" };
    const { context, seen } = setup({
      runs: [record(1, owner, "test")],
      claims: [claim("1.1", ownerAgent(owner, 1))],
    });
    expect(await recoverInterrupted(context, WS, "test")).toBeUndefined();
    expect([seen.ended, seen.written]).toEqual([[], []]);
  });

  it("touches nothing of an owner it cannot judge", async () => {
    const { context, seen } = setup({ ...all, fail: ["alive"] });
    expect(await recoverInterrupted(context, WS, "test", now)).toBeUndefined();
    expect([seen.ended, seen.cleared, seen.written]).toEqual([[], [], []]);
  });

  it("leaves a run whose processes or record could not be handled to a later call", async () => {
    for (const port of ["end", "clear"] as const) {
      const { context, seen } = setup({ runs: RUNS, fail: [port] });
      const note = await recoverInterrupted(context, WS, "test", now);
      expect(note).toBeUndefined();
      expect([seen.cleared, seen.batches]).toEqual([[], []]);
    }
  });

  it("counts the runs when the journal cannot be written", async () => {
    const { context, seen } = setup({ runs: RUNS, fail: ["append"] });
    expect(await recoverInterrupted(context, WS, "test", now)).toContain(
      "3 run(s) were under way, 6 process(es) were ended",
    );
    expect(seen.batches).toEqual([]);
  });

  it("drops no claim when the claims or the lock fail", async () => {
    for (const port of ["claims", "write", "lock"] as const) {
      const { context, seen } = setup({ claims: CLAIMS, fail: [port] });
      const note = await recoverInterrupted(context, WS, "test", now);
      expect(note).toBeUndefined();
      expect(seen.written).toEqual([]);
    }
  });
});

describe("dropDeadClaims", () => {
  it("drops by its own owner port and tells how many", async () => {
    const { context, seen } = setup({ claims: CLAIMS });
    expect(await dropDeadClaims(context, WS, "dispatch_invention")).toBe(2);
    expect(await dropDeadClaims(context, WS, "dispatch_invention")).toBe(0);
    expect(seen.written).toHaveLength(1);
    expect(seen.asked).toEqual([DEAD.pid, LIVE.pid, LIVE.pid]);
  });

  it("drops nothing without the owner port", async () => {
    const { context, seen } = setup({ claims: CLAIMS, without: ["alive"] });
    expect(await dropDeadClaims(context, WS, "test")).toBe(0);
    expect(seen.locks).toBe(0);
  });
});
