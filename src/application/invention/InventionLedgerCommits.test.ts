import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  applyAndCommit,
  changeInWorkspace,
  commitCommands,
  commitLedger,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

type StoreLock = NonNullable<InventionLedgerStore["lock"]>;

const WS = "/work/space";
const sources = [{ basis: "observed" as const, reference: "r" }];
const scope = { operation: "test_operation", workspace: WS };
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge,
});
const setup = () => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const events: InventionEvent[] = [];
  const appendEvent = vi.fn(async (_ws: string, event: InventionEvent) => {
    events.push(event);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    appendEvent,
  };
  const probe = {} as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, events, appendEvent };
};
const started = async () => {
  const state = setup();
  state.ledgers.set(WS, startInvention("Thing", "g"));
  return state;
};
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("changeInWorkspace", () => {
  it("returns the node's row and bumps the revision", async () => {
    const { context, ledgers } = await started();
    const revision = ledgers.get(WS)?.revision ?? 0;
    const result = await changeInWorkspace(context, scope, know("1"));
    expect(result.ok && result.value.node?.node_id).toBe("1");
    expect(ledgers.get(WS)?.revision).toBe(revision + 1);
  });

  it("lands two concurrent changes on one workspace", async () => {
    const { context, ledgers } = await started();
    const revision = ledgers.get(WS)?.revision ?? 0;
    await Promise.all([
      changeInWorkspace(context, scope, know("1")),
      changeInWorkspace(context, scope, know("1")),
    ]);
    expect(ledgers.get(WS)?.revision).toBe(revision + 2);
  });

  it("refuses a workspace without an invention", async () => {
    const { context, write } = setup();
    const result = await changeInWorkspace(context, scope, know("1"));
    expect(result.ok).toBe(false);
    expect(message(result)).toContain("start_invention");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("applyAndCommit", () => {
  it("refuses a violating command with the violation's message and writes nothing", async () => {
    const { context, ledgers, write } = await started();
    const ledger = ledgers.get(WS) as InventionLedger;
    const writes = write.mock.calls.length;
    const result = await applyAndCommit(context, scope, {
      ledger,
      command: know("1.2.2"),
    });
    expect(result.ok).toBe(false);
    expect(message(result)).toContain("1.2.2");
    expect(write.mock.calls.length).toBe(writes);
    expect(ledgers.get(WS)).toBe(ledger);
  });
});

describe("commitLedger", () => {
  it("refuses a ledger that breaks the schema and writes and logs nothing", async () => {
    const { context, ledgers, write, appendEvent } = await started();
    const ledger = ledgers.get(WS) as InventionLedger;
    const root = ledger.nodes["1"] as InventionLedger["nodes"][string];
    const broken: InventionLedger = {
      ...ledger,
      nodes: { ...ledger.nodes, "1": { ...root, goal: "g".repeat(4001) } },
    };
    const result = await commitLedger(context, scope, broken, {
      node_id: "1",
      entries: [{ command: know("1"), revision: 2 }] as never,
    });
    expect(message(result)).toMatch(
      /^The change would leave the ledger invalid at "nodes\.1\.goal": .*Nothing was written\.$/u,
    );
    expect(write).not.toHaveBeenCalled();
    expect(appendEvent).not.toHaveBeenCalled();
  });

  it("passes a store write failure through unchanged", async () => {
    const { context, ledgers } = await started();
    const failure = new AnalysisInputError(
      "w",
      { userMessage: "disk full", conformsToInputContract: true },
      [],
    );
    const failing = {
      ...context,
      store: {
        ...context.store,
        write: async () => ({ ok: false, error: failure }),
      },
    } as unknown as InventionServiceContext;
    const ledger = ledgers.get(WS) as InventionLedger;
    const result = await commitLedger(failing, scope, ledger, { node_id: "1" });
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error).toBe(failure);
  });

  it("adds the recorded interface id to a passing build report", async () => {
    const { context, ledgers } = await started();
    const ledger = ledgers.get(WS) as InventionLedger;
    const root = ledger.nodes["1"] as InventionLedger["nodes"][string];
    const recorded = {
      ...ledger,
      nodes: {
        ...ledger.nodes,
        "1": {
          ...root,
          build: {
            files: [],
            test_files: [],
            test_command: ["t"],
            passed: true,
            exit_code: 0,
            duration_ms: 1,
            build_id: 2,
            attempts: 1,
            loc: 0,
            upstream_build_ids: [],
            interface_id: 2,
          },
        },
      },
    } as InventionLedger;
    const report = {
      passed: true,
      loc: 0,
      exit_code: 0,
      timed_out: false,
      duration_ms: 1,
      output_tail: "",
    };
    const result = await commitLedger(context, scope, recorded, {
      node_id: "1",
      build: report,
    });
    expect(result.ok && result.value.build?.interface_id).toBe(2);
  });
});

const failure = new AnalysisInputError(
  "w",
  { userMessage: "log full", conformsToInputContract: true },
  [],
);
const children = [
  { title: "A", goal: "ga" },
  { title: "B", goal: "gb" },
];
const split = {
  kind: "decide" as const,
  node_id: "1",
  decision: { kind: "split" as const, glue: "join", children },
};
const regroup = {
  kind: "decide" as const,
  node_id: "1",
  decision: {
    kind: "regroup" as const,
    title: "M",
    goal: "gm",
    glue: "join2",
    knowledge,
    second: { title: "C", goal: "gc" },
  },
};

describe("stale revision", () => {
  it("refuses a mismatched expected revision and writes nothing", async () => {
    const { context, write, events } = await started();
    const result = await changeInWorkspace(
      context,
      { ...scope, expectedRevision: 7 },
      know("1"),
    );
    expect(result.ok).toBe(false);
    expect(message(result)).toBe(
      "The ledger is at revision 1, not 7; inspect it and retry.",
    );
    expect(result.ok ? undefined : result.error).toMatchObject({
      issues: [{ observed: { rule: "stale_revision", node_id: "1" } }],
    });
    expect(write).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("accepts a matching expected revision", async () => {
    const { context, ledgers } = await started();
    const result = await changeInWorkspace(
      context,
      { ...scope, expectedRevision: 1 },
      know("1"),
    );
    expect(result.ok).toBe(true);
    expect(ledgers.get(WS)?.revision).toBe(2);
  });
});

describe("events", () => {
  it("logs revisions 2 and 3 in order, with operation and time", async () => {
    const state = await started();
    await changeInWorkspace(state.context, scope, know("1"));
    await changeInWorkspace(state.context, scope, split);
    expect(state.events.map((event) => event.revision)).toEqual([2, 3]);
    expect(state.events.map((event) => event.command.kind)).toEqual([
      "record_knowledge",
      "decide",
    ]);
    expect(state.events[0]?.operation).toBe("test_operation");
    expect(Number.isNaN(Date.parse(state.events[0]?.at ?? ""))).toBe(false);
  });

  it("stores a regroup decision in request form and replays to the ledger", async () => {
    const state = await started();
    await changeInWorkspace(state.context, scope, know("1"));
    await changeInWorkspace(state.context, scope, split);
    const regrouped = await changeInWorkspace(state.context, scope, regroup);
    expect(regrouped.ok).toBe(true);
    const last = state.events.at(-1)?.command;
    expect(last).toMatchObject({
      decision: {
        kind: "regroup",
        what_it_is: "x",
        what_it_does: "y",
        sources,
      },
    });
    expect(last).not.toHaveProperty("decision.knowledge");
    const first: InventionEvent = {
      revision: 1,
      at: new Date().toISOString(),
      operation: "start_invention",
      command: { kind: "start", name: "Thing", goal: "g" },
    };
    const replayed = replayInventionEvents([first, ...state.events]);
    expect(replayed).toEqual(ok(state.ledgers.get(WS)));
  });

  it("works without appendEvent", async () => {
    const state = await started();
    const bare = {
      ...state.context,
      store: {
        read: state.context.store.read,
        write: state.context.store.write,
      },
    };
    const result = await changeInWorkspace(bare, scope, know("1"));
    expect(result.ok).toBe(true);
  });

  it("reports an append failure after the write, saying the ledger was saved", async () => {
    const state = await started();
    const failing = {
      ...state.context,
      store: {
        ...state.context.store,
        appendEvent: async () => ({ ok: false as const, error: failure }),
      },
    };
    const result = await changeInWorkspace(failing, scope, know("1"));
    expect(result.ok).toBe(false);
    expect(state.ledgers.get(WS)?.revision).toBe(2);
    const error = result.ok ? undefined : result.error;
    expect(error?.userMessage).toContain("The ledger was saved");
    expect(error?.userMessage).toContain("event was not");
  });

  it("runs inside the store lock when there is one", async () => {
    const state = await started();
    const lock = vi.fn();
    const held: StoreLock = (workspace, operation, task) => {
      lock(workspace, operation, task);
      return task();
    };
    const locked = {
      ...state.context,
      store: { ...state.context.store, lock: held },
    };
    await changeInWorkspace(locked, scope, know("1"));
    expect(lock).toHaveBeenCalledWith(
      WS,
      "test_operation",
      expect.any(Function),
    );
  });
});

describe("commitCommands", () => {
  it("writes once and logs one event per command with consecutive revisions", async () => {
    const state = await started();
    const ledger = {
      ...(state.ledgers.get(WS) as InventionLedger),
      revision: 4,
    };
    const result = await commitCommands(state.context, scope, ledger, [
      know("1"),
      split,
    ]);
    expect(result.ok).toBe(true);
    expect(state.write).toHaveBeenCalledTimes(1);
    expect(state.events.map((event) => event.revision)).toEqual([3, 4]);
  });
});
