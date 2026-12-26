import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

type StoreLock = NonNullable<InventionLedgerStore["lock"]>;

const WS = "/work/space";
const COMMIT = "a".repeat(40);
const request = { workspace: WS, name: "Thing", goal: "g" };
const setup = (probe: Partial<InventionBuildProbe> = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const events: InventionEvent[] = [];
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    appendEvent: async (_ws, event) => {
      events.push(event);
      return ok(null);
    },
  };
  const context: InventionServiceContext = {
    store,
    probe: probe as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, events };
};
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("startInWorkspace", () => {
  it("stores a new invention without a base commit when the probe cannot tell", async () => {
    const { context, ledgers } = setup();
    const result = await startInWorkspace(context, request);
    expect(result.ok).toBe(true);
    expect(ledgers.get(WS)?.name).toBe("Thing");
    expect(ledgers.get(WS)).not.toHaveProperty("base_commit");
    expect(result.ok && result.value.node?.node_id).toBe("1");
  });

  it("omits base_commit when the probe returns no commit", async () => {
    const { context, ledgers } = setup({ baseCommit: async () => ok(null) });
    await startInWorkspace(context, request);
    expect(ledgers.get(WS)).not.toHaveProperty("base_commit");
  });

  it("records the base commit and logs a start event with it", async () => {
    const baseCommit = vi.fn(async () => ok(COMMIT));
    const { context, ledgers, events } = setup({ baseCommit });
    const result = await startInWorkspace(context, request);
    expect(result.ok).toBe(true);
    expect(baseCommit).toHaveBeenCalledWith(WS, "start_invention");
    expect(ledgers.get(WS)?.base_commit).toBe(COMMIT);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      revision: 1,
      operation: "start_invention",
      command: { kind: "start", name: "Thing", goal: "g", base_commit: COMMIT },
    });
    expect(replayInventionEvents(events)).toEqual(ok(ledgers.get(WS)));
  });

  it.each([{}, { architecture_first: false }])(
    "preserves the original ledger and event shape when the mode is disabled (%j)",
    async (options) => {
      const { context, ledgers, events } = setup();
      await startInWorkspace(context, { ...request, ...options });
      expect(ledgers.get(WS)).not.toHaveProperty("architecture_first");
      expect(events[0]?.command).toEqual({
        kind: "start",
        name: "Thing",
        goal: "g",
      });
      expect(replayInventionEvents(events)).toEqual(ok(ledgers.get(WS)));
    },
  );

  it("records and replays architecture-first mode alongside the base commit", async () => {
    const { context, ledgers, events } = setup({
      baseCommit: async () => ok(COMMIT),
    });
    const result = await startInWorkspace(context, {
      ...request,
      architecture_first: true,
    });
    expect(result.ok).toBe(true);
    expect(ledgers.get(WS)).toMatchObject({
      architecture_first: true,
      base_commit: COMMIT,
    });
    expect(events[0]?.command).toEqual({
      kind: "start",
      name: "Thing",
      goal: "g",
      architecture_first: true,
      base_commit: COMMIT,
    });
    expect(replayInventionEvents(events)).toEqual(ok(ledgers.get(WS)));
  });

  it("works without appendEvent and runs under the store lock", async () => {
    const state = setup();
    const lock = vi.fn();
    const held: StoreLock = (workspace, operation, task) => {
      lock(workspace, operation, task);
      return task();
    };
    const context = {
      ...state.context,
      store: { read: state.context.store.read, write: state.write, lock: held },
    };
    const result = await startInWorkspace(context, request);
    expect(result.ok).toBe(true);
    expect(lock).toHaveBeenCalledWith(
      WS,
      "start_invention",
      expect.any(Function),
    );
  });

  it("refuses a second start, naming the invention and writing nothing", async () => {
    const { context, ledgers, write, events } = setup();
    await startInWorkspace(context, request);
    const before = ledgers.get(WS);
    const again = await startInWorkspace(context, {
      ...request,
      name: "Other",
    });
    expect(again.ok).toBe(false);
    expect(message(again)).toBe(
      'This workspace already holds the invention "Thing". Inspect it with inspect_invention or choose another workspace.',
    );
    expect(again.ok ? undefined : again.error).toMatchObject({
      issues: [{ path: ["workspace"] }],
    });
    expect(ledgers.get(WS)).toBe(before);
    expect(write).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
  });

  it("reports an append failure after the write, saying the ledger was saved", async () => {
    const state = setup();
    const failure = new AnalysisInputError(
      "w",
      { userMessage: "log full", conformsToInputContract: true },
      [],
    );
    const context = {
      ...state.context,
      store: {
        ...state.context.store,
        appendEvent: async () => ({ ok: false as const, error: failure }),
      },
    };
    const result = await startInWorkspace(context, request);
    expect(result.ok).toBe(false);
    expect(state.ledgers.has(WS)).toBe(true);
    const error = result.ok ? undefined : result.error;
    expect(error?.userMessage).toContain("The ledger was saved");
  });
});
