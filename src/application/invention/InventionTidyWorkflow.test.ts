import { describe, expect, it } from "vitest";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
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
import { tidyInWorkspace } from "./InventionTidyWorkflow.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];

const setup = () => {
  const ledgers = new Map<string, InventionLedger>();
  const events: InventionEvent[] = [];
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    appendEvent: async (_ws, event) => {
      events.push(event);
      return ok(null);
    },
  };
  const context: InventionServiceContext = {
    store,
    probe: { measure: async () => ok([]) } as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, events };
};

const withSplit = async () => {
  const state = setup();
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  const knowledge = {
    what_it_is: "x",
    what_it_does: "y",
    sources,
  };
  await changeInWorkspace(context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge,
  });
  await changeInWorkspace(context, scope, {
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
  return state;
};

describe("tidyInWorkspace", () => {
  it("previews glue-free splits and writes nothing", async () => {
    const { context, ledgers, events } = await withSplit();
    const before = ledgers.get(WS);
    const count = events.length;
    const result = await tidyInWorkspace(context, {
      workspace: WS,
      apply: false,
    });
    if (!result.ok) throw result.error;
    expect(result.value.tidied).toEqual(["1"]);
    expect(result.value.would_refuse).toEqual([]);
    expect(ledgers.get(WS)).toBe(before);
    expect(events).toHaveLength(count);
  });

  it("switches the splits, logs one event each and replays to the ledger", async () => {
    const { context, ledgers, events } = await withSplit();
    const count = events.length;
    const result = await tidyInWorkspace(context, {
      workspace: WS,
      apply: true,
    });
    if (!result.ok) throw result.error;
    expect(result.value.tidied).toEqual(["1"]);
    const stored = ledgers.get(WS) as InventionLedger;
    expect(stored.nodes["1"]?.decision).toMatchObject({
      kind: "split",
      integration: "none",
    });
    expect(events).toHaveLength(count + 1);
    const replayed = replayInventionEvents(events);
    if (!replayed.ok) throw new Error(replayed.error);
    expect(replayed.value).toEqual(stored);
    const again = await tidyInWorkspace(context, {
      workspace: WS,
      apply: true,
    });
    expect(again.ok && again.value.tidied).toEqual([]);
    expect(events).toHaveLength(count + 1);
  });

  it("rejects a stale expected revision", async () => {
    const { context } = await withSplit();
    const result = await tidyInWorkspace(context, {
      workspace: WS,
      apply: true,
      expected_revision: 1,
    });
    expect(result.ok).toBe(false);
  });

  it("fails with no invention", async () => {
    const { context } = setup();
    const result = await tidyInWorkspace(context, {
      workspace: WS,
      apply: false,
    });
    expect(result.ok).toBe(false);
  });
});
