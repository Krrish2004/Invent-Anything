import { describe, expect, it } from "vitest";

import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import {
  activeRunOf,
  agentOwner,
  type ProcessOwner,
} from "../../domain/invention/inventionRunOwners.js";
import { ok } from "../../domain/result.js";
import { dispatchAgent, recoverAtEntry } from "./InventionActiveRunsEntry.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

type Context = Parameters<typeof recoverAtEntry>[0];

const WS = "/work/space";
const AT = "2026-11-27T10:00:00.000Z";
const LIVE = { pid: 100, started: "5" };
const DEAD = { pid: 200, started: "6" };
const BRIEF = `${WS}/.ia/briefs/1.1.md`;

/**
 * A context with one recorded builder run of `owner`; only `DEAD` has ended. Progress goes to
 * `reader`, to the returned `events` without one, and nowhere when it is null.
 */
const setup = (owner: ProcessOwner, reader?: (() => void) | null) => {
  const events: InventionProgressEvent[] = [];
  const cleared: string[] = [];
  const run = activeRunOf("00000001", ["node", "run.mjs", BRIEF], owner, AT);
  const probe = {
    readActiveRuns: async () => ok([run]),
    ownerAlive: async (asked: ProcessOwner) => asked.pid !== DEAD.pid,
    endRunProcesses: async () => 1,
    clearActiveRun: async (_ws: string, id: string) => {
      cleared.push(id);
    },
  };
  const listen = (event: InventionProgressEvent) => events.push(event);
  const context = {
    store: {},
    probe,
    queue: new WorkspaceQueue(),
    ...(reader !== null && { progress: reader ?? listen }),
  } as unknown as Context;
  return { context, events, cleared };
};

describe("recoverAtEntry", () => {
  it("reports a recovery as the progress event recovered, with its sentence", async () => {
    const { context, events, cleared } = setup(DEAD);
    await recoverAtEntry(context, WS, "dispatch_invention");
    expect(cleared).toEqual(["00000001"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      operation: "dispatch_invention",
      event: "recovered",
      done: 0,
      total: 0,
      note: "IA recovered from an interrupted call: 1 run(s) were under way, 1 process(es) were ended, 0 claim(s) of a dead process were dropped.",
    });
  });

  it("reports nothing when there was nothing to recover", async () => {
    const { context, events, cleared } = setup(LIVE);
    await recoverAtEntry(context, WS, "dispatch_invention");
    expect([events, cleared]).toEqual([[], []]);
  });

  it("does not fail the call when the reader of progress throws", async () => {
    const { context, cleared } = setup(DEAD, () => {
      throw new Error("no reader");
    });
    await recoverAtEntry(context, WS, "plan_invention");
    expect(cleared).toEqual(["00000001"]);
  });

  it("recovers without a reader of progress", async () => {
    const { context, events, cleared } = setup(DEAD, null);
    await recoverAtEntry(context, WS, "plan_invention");
    expect([events, cleared]).toEqual([[], ["00000001"]]);
  });
});

describe("dispatchAgent", () => {
  it("names this process and a slot of its own for every leaf", async () => {
    const probe = { processOwner: async () => LIVE };
    const first = await dispatchAgent(probe, 0);
    const second = await dispatchAgent(probe, 0);
    expect(agentOwner(first)).toEqual(LIVE);
    expect(agentOwner(second)).toEqual(LIVE);
    expect(second).not.toBe(first);
  });

  it("keeps the old name without the owner port", async () => {
    expect(await dispatchAgent({}, 2)).toBe("ia-dispatch-3");
  });

  it("keeps the old name when the owner port fails", async () => {
    const probe = {
      processOwner: async (): Promise<ProcessOwner> => {
        throw new Error("no /proc");
      },
    };
    expect(await dispatchAgent(probe, 0)).toBe("ia-dispatch-1");
  });
});
