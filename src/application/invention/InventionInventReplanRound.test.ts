import { describe, expect, it } from "vitest";

import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { ok } from "../../domain/result.js";
import type { InventionCommand } from "../../domain/invention/inventionMethod.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import { replanFailed } from "./InventionInventReplanRound.js";
import type { Tally } from "./InventionInventTally.js";

const WS = "/ws";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };

/** A real in-memory ledger: the root split in two, both leaves decided atomic. */
const setup = async () => {
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    appendEvent: async () => ok(null),
  };
  const events: InventionProgressEvent[] = [];
  const context: InventionServiceContext = {
    store,
    probe: {} as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  const run = (command: InventionCommand) =>
    changeInWorkspace(context, scope, command);
  await run({ kind: "record_knowledge", node_id: "1", knowledge });
  await run({
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "split",
      glue: "join",
      children: [
        { title: "Left", goal: "l" },
        { title: "Right", goal: "r" },
      ],
    },
  });
  for (const id of ["1.1", "1.2"]) {
    await run({ kind: "record_knowledge", node_id: id, knowledge });
    await run({
      kind: "decide",
      node_id: id,
      decision: { kind: "atomic_fact", statement: "f", sources },
    });
  }
  const decided = (id: string) => ledgers.get(WS)?.nodes[id]?.decision !== null;
  return { context, events, decided };
};

const failure = (node_id: string) => ({ node_id, attempts: 1, passed: false });
const planned = (node_id: string, decided: string | null) => ({
  node_id,
  attempts: 1,
  decided,
});
const tallyOf = (over: object = {}) =>
  ({
    planned: [planned("1.1", "atomic_fact"), planned("1.2", null)],
    dispatched: [failure("1.1"), failure("1.2")],
    refusals: new Map<string, string>(),
    replans: { previous: new Map(), counts: new Map() },
    cancelled: false,
    ...over,
  }) as unknown as Tally;

describe("replanFailed", () => {
  it("does nothing once the run is cancelled", async () => {
    const { context, events, decided } = await setup();
    const result = await replanFailed(
      context,
      WS,
      tallyOf({ cancelled: true }),
      0,
    );
    expect(result).toEqual(ok(0));
    expect(decided("1.1")).toBe(true);
    expect(events).toEqual([]);
  });

  it("reopens only leaves the planner decided and reports the count", async () => {
    const { context, events, decided } = await setup();
    const result = await replanFailed(context, WS, tallyOf(), 0);
    expect(result).toEqual(ok(1));
    expect(decided("1.1")).toBe(false);
    expect(decided("1.2")).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      operation: "invent",
      event: "replanning",
      done: 1,
      total: 1,
    });
  });

  it("looks only at outcomes since the given index", async () => {
    const { context, events, decided } = await setup();
    const tally = tallyOf({
      planned: [planned("1.1", "atomic_fact"), planned("1.2", "atomic_fact")],
    });
    const result = await replanFailed(context, WS, tally, 1);
    expect(result).toEqual(ok(1));
    expect(decided("1.1")).toBe(true);
    expect(decided("1.2")).toBe(false);
    expect(events[0]).toMatchObject({ done: 1, total: 2 });
  });

  it("sends no event when nothing reopened and notes the refusal", async () => {
    const { context, events } = await setup();
    const tally = tallyOf({
      planned: [planned("1.9", "atomic_fact")],
      dispatched: [failure("1.9")],
    });
    tally.refusals.set("1.9", "tests red");
    const result = await replanFailed(context, WS, tally, 0);
    expect(result).toEqual(ok(0));
    expect(events).toEqual([]);
    expect(tally.refusals.get("1.9")).toMatch(
      /^tests red; IA could not reopen it to replan: ./,
    );
  });
});
