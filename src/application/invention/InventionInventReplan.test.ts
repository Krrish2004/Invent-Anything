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
import {
  MAX_REPLANS,
  reopenFailed,
  type Replans,
} from "./InventionInventReplan.js";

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

const replansOf = (counts: [string, number][] = []): Replans => ({
  previous: new Map(),
  counts: new Map(counts),
});
const failure = (node_id: string, extra: object = {}) => ({
  node_id,
  attempts: 1,
  passed: false,
  ...extra,
});

describe("reopenFailed", () => {
  it("allows two replans per node", () => {
    expect(MAX_REPLANS).toBe(2);
  });

  it("reopens a node never replanned and counts exactly one replan", async () => {
    const { context, decided } = await setup();
    const replans = replansOf();
    const result = await reopenFailed(context, WS, [failure("1.1")], {
      planned: new Set(["1.1"]),
      replans,
    });
    expect(result.ok && result.value.reopened).toBe(1);
    expect(decided("1.1")).toBe(false);
    expect(decided("1.2")).toBe(true);
    expect(replans.counts.get("1.1")).toBe(1);
    expect(replans.previous.get("1.1")).toBe(
      "The build failed and gave no reason.",
    );
  });

  it("reopens at one replan, remembers the reason, and stops at two", async () => {
    const { context, decided } = await setup();
    const replans = replansOf([
      ["1.1", MAX_REPLANS - 1],
      ["1.2", MAX_REPLANS],
    ]);
    const entries = [
      failure("1.1", { reason: "tests red" }),
      failure("1.2", { reason: "tests red" }),
    ];
    const result = await reopenFailed(context, WS, entries, {
      planned: new Set(["1.1", "1.2"]),
      replans,
    });
    expect(result.ok && result.value.reopened).toBe(1);
    expect(decided("1.1")).toBe(false);
    expect(decided("1.2")).toBe(true);
    expect(replans.counts.get("1.1")).toBe(2);
    expect(replans.counts.get("1.2")).toBe(2);
    expect([...replans.previous]).toEqual([["1.1", "tests red"]]);
  });

  it("skips unplanned nodes, passed nodes and nodes that never started", async () => {
    const { context, decided } = await setup();
    const entries = [
      failure("1.1"),
      failure("1.2", { passed: true }),
      failure("idle", { not_started: true }),
      failure("gone", { passed: true, not_started: true }),
    ];
    const result = await reopenFailed(context, WS, entries, {
      planned: new Set(["1.2", "idle", "gone"]),
      replans: replansOf(),
    });
    expect(result.ok && result.value.reopened).toBe(0);
    expect(decided("1.1")).toBe(true);
    expect(decided("1.2")).toBe(true);
  });

  it("keeps a planned decision when a run fault stalled its build", async () => {
    const { context, decided } = await setup();
    const replans = replansOf();
    const entries = [failure("1.1", { stalled: { class: "host_short" } })];
    const result = await reopenFailed(context, WS, entries, {
      planned: new Set(["1.1"]),
      replans,
    });
    expect(result.ok && result.value.reopened).toBe(0);
    expect(decided("1.1")).toBe(true);
    expect(replans.counts.size).toBe(0);
  });

  it("judges a node by its last outcome only", async () => {
    const { context, decided } = await setup();
    const entries = [failure("1.1"), failure("1.1", { passed: true })];
    const result = await reopenFailed(context, WS, entries, {
      planned: new Set(["1.1"]),
      replans: replansOf(),
    });
    expect(result.ok && result.value.reopened).toBe(0);
    expect(decided("1.1")).toBe(true);
  });

  it("returns the refusal when a node cannot reopen and does not count it", async () => {
    const { context } = await setup();
    const replans = replansOf();
    const result = await reopenFailed(context, WS, [failure("1.9")], {
      planned: new Set(["1.9"]),
      replans,
    });
    if (!result.ok) throw new Error("expected ok");
    expect(result.value.reopened).toBe(0);
    expect([...result.value.refused.keys()]).toEqual(["1.9"]);
    expect(replans.counts.has("1.9")).toBe(false);
    expect(replans.previous.size).toBe(0);
  });
});
