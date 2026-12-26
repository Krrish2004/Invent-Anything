import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  replayInventionEvents,
  type InventionEvent,
} from "../../domain/invention/inventionEvents.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { applyInventionCommand } from "../../domain/invention/inventionMethod.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { extendInWorkspace } from "./InventionExtendWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const planned = (id: string, path: string): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}.`,
  knowledge,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: [],
    files: [path],
  },
  build: null,
});
const split = (id: string): InventionNode => ({
  ...planned(id, "x"),
  decision: { kind: "split", glue: "g" },
});
const twoLeaves = (): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 9,
  nodes: Object.fromEntries(
    [split("1"), planned("1.1", "src/a.ts"), planned("1.2", "src/c.ts")].map(
      (node) => [node.node_id, node],
    ),
  ),
});
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    files: ["src/new.ts"],
    apply: false,
    ...over,
  }) as never;
const setup = (
  ledger: InventionLedger,
  imports: Record<string, string[]> | null = {},
) => {
  const ledgers = new Map([[WS, ledger]]);
  const events: InventionEvent[] = [];
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: vi.fn(async (ws: string, next: InventionLedger) => {
      ledgers.set(ws, next);
      return ok(null);
    }),
    appendEvent: async (_ws: string, event: InventionEvent) => {
      events.push(event);
      return ok(null);
    },
  };
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 30 }))),
    ...(imports === null
      ? {}
      : { imports: async () => ok(new Map(Object.entries(imports))) }),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, events, write: store.write };
};

describe("extendInWorkspace", () => {
  it("previews placements and writes nothing", async () => {
    const { context, write, events } = setup(twoLeaves(), {
      "src/new.ts": ["src/a.ts"],
    });
    const result = await extendInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.placements).toEqual([
      expect.objectContaining({
        path: "src/new.ts",
        anchor: "1.1",
        side: "after",
        leaf_id: "1.1.2",
        depends_on: ["1.1.1"],
      }),
    ]);
    expect(result.value.would_refuse).toEqual([]);
    expect(write).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it("reads imports of the new and the existing tree files in one call", async () => {
    const imports = vi.fn(async () => ok(new Map<string, string[]>()));
    const { context } = setup(twoLeaves());
    const probe = { ...context.probe, imports } as InventionBuildProbe;
    await extendInWorkspace({ ...context, probe }, request());
    expect(imports).toHaveBeenCalledTimes(1);
    expect((imports.mock.calls[0] as unknown[] | undefined)?.[1]).toEqual(
      expect.arrayContaining(["src/new.ts", "src/a.ts", "src/c.ts"]),
    );
  });

  it("applies insertions, logs one event each, and the events replay", async () => {
    const root = {
      kind: "record_knowledge",
      node_id: "1",
      knowledge,
    } as const;
    const splitRoot = {
      kind: "decide",
      node_id: "1",
      decision: {
        kind: "split",
        glue: "g",
        children: [
          { title: "Left", goal: "l" },
          { title: "Right", goal: "r" },
        ],
      },
    } as const;
    let base = startInvention("Thing", "goal");
    const prefix: InventionEvent[] = [];
    const log = (command: InventionEvent["command"], revision: number) =>
      prefix.push({
        revision,
        at: new Date().toISOString(),
        operation: "test",
        command,
      });
    log({ kind: "start", name: "Thing", goal: "goal" }, base.revision);
    for (const command of [root, splitRoot]) {
      const next = applyInventionCommand(base, command as never);
      if (!next.ok) throw new Error(next.error.message);
      base = next.value;
      log(command as never, base.revision);
    }
    const { context, ledgers, events } = setup(base, {
      "src/b.ts": ["src/a.ts"],
    });
    const result = await extendInWorkspace(
      context,
      request({ files: ["src/a.ts", "src/b.ts"], apply: true }),
    );
    if (!result.ok) throw result.error;
    const written = ledgers.get(WS) as InventionLedger;
    const placements = result.value.placements ?? [];
    expect(placements).toHaveLength(2);
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.command.kind === "insert")).toBe(true);
    expect(written.nodes[placements[0]?.anchor ?? ""]?.decision?.kind).toBe(
      "split",
    );
    const statuses = inventionStatuses(written);
    for (const placement of placements)
      expect(written.nodes[placement.leaf_id]).toBeDefined();
    // New leaves carry no knowledge yet; earlier unfinished leaves hold them waiting.
    for (const placement of placements)
      expect(["needs_knowledge", "waiting"]).toContain(
        statuses.get(placement.leaf_id),
      );
    expect(written.nodes[placements[1]?.leaf_id ?? ""]?.knowledge).toBeNull();
    const replayed = replayInventionEvents([...prefix, ...events]);
    expect(replayed.ok && replayed.value).toEqual(written);
  });

  it("refuses without an imports probe", async () => {
    const { context } = setup(twoLeaves(), null);
    const result = await extendInWorkspace(context, request());
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).userMessage,
    ).toContain("imports");
  });

  it("refuses a tree_order conflict and writes nothing", async () => {
    const { context, write } = setup(twoLeaves(), {
      "src/new.ts": ["src/c.ts"],
      "src/a.ts": ["src/new.ts"],
    });
    const result = await extendInWorkspace(context, request({ apply: true }));
    expect(JSON.stringify(!result.ok && result.error)).toContain("tree_order");
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a stale expected_revision", async () => {
    const { context, write } = setup(twoLeaves());
    const result = await extendInWorkspace(
      context,
      request({ apply: true, expected_revision: 3 }),
    );
    expect(JSON.stringify(!result.ok && result.error)).toContain(
      "stale_revision",
    );
    expect(write).not.toHaveBeenCalled();
  });
});
