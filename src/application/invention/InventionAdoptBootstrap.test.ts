import { describe, expect, it, vi } from "vitest";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import { replayInventionEvents } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const WS = "/work/my-project";
const FILES = ["src/a.ts", "src/b.ts", "src/c.ts"];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};

const GRAPH: [string, string[]][] = [
  ["src/b.ts", ["src/a.ts"]],
  ["src/c.ts", ["src/b.ts"]],
  ["src/a.test.ts", ["src/a.ts"]],
  ["src/b.test.ts", ["src/b.ts"]],
  ["src/c.test.ts", ["src/c.ts"]],
];
const setup = (config: InventionWorkspaceConfig, withFacts = false) => {
  const ledgers = new Map<string, InventionLedger>();
  const events: InventionEvent[] = [];
  let current = config;
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const writeConfig = vi.fn(
    async (_ws: string, next: InventionWorkspaceConfig) => {
      current = next;
      return ok(null);
    },
  );
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
    appendEvent: async (_ws, event) => {
      events.push(event);
      return ok(null);
    },
    readConfig: async () => ok(current),
    writeConfig,
  };
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 60 }))),
    runTest: vi.fn(async () => ok(passRun)),
    imports: async (_ws: string, paths: readonly string[]) =>
      ok(new Map(GRAPH.filter(([path]) => paths.includes(path)))),
    listTests: async () =>
      ok(["src/a.test.ts", "src/b.test.ts", "src/c.test.ts"]),
    describeSource: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          doc: "Does a thing.",
          exports: [{ signature: "run(): void", doc: "Run." }],
          imports: [],
        })),
      ),
    ...(withFacts
      ? {
          runnerFacts: async () =>
            ok({
              packageJson: { devDependencies: { vitest: "1" } },
              files: [],
            }),
        }
      : {}),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, events, write, writeConfig };
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    files: FILES,
    apply: true,
    build: true,
    require_red: false,
    concurrency: 1,
    ...over,
  }) as never;
const runner = { test_runner: { command: ["run-tests"] } };

describe("adoptInWorkspace bootstrap", () => {
  it("starts an invention, adopts every leaf and builds to complete", async () => {
    const { context, ledgers, events } = setup(runner);
    const result = await adoptInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const ledger = ledgers.get(WS) as InventionLedger;
    expect(ledger.name).toBe("my-project");
    expect(ledger.nodes["1"]?.goal).toBe("Rebuild 3 files in build order.");
    const nodes = Object.values(ledger.nodes);
    const splits = nodes.filter((n) => n.decision?.kind === "split");
    expect(splits.length).toBeGreaterThan(0);
    for (const split of splits)
      expect(split.decision).toMatchObject({ integration: "none" });
    const leaves = nodes.filter((n) => n.decision?.kind === "buildable");
    const files = leaves.flatMap((n) =>
      n.decision?.kind === "buildable" ? (n.decision.files ?? []) : [],
    );
    expect([...files].sort()).toEqual(FILES);
    for (const leaf of leaves) {
      expect(leaf.knowledge?.what_it_is).toBeDefined();
      expect(leaf.build).not.toBeNull();
    }
    expect(result.value.phase).toBe("complete");
    expect(result.value.remaining).toEqual([]);
    expect(result.value.adopted).toHaveLength(leaves.length);
    const replayed = replayInventionEvents(events);
    if (!replayed.ok) throw new Error(replayed.error);
    expect(replayed.value).toEqual(ledger);
  });

  it("notes a file over twice the limit, adopts the rest and skips the build", async () => {
    const { context } = setup(runner);
    const big: InventionServiceContext = {
      ...context,
      probe: {
        ...context.probe,
        measure: async (_ws: string, paths: readonly string[]) =>
          ok(
            paths.map((path) => ({
              path,
              sha256: "a".repeat(64),
              loc: path === "src/c.ts" ? 300 : 60,
            })),
          ),
      } as InventionBuildProbe,
    };
    const preview = await adoptInWorkspace(big, request({ apply: false }));
    if (!preview.ok) throw preview.error;
    expect(preview.value.limitations).toEqual([
      expect.stringContaining("src/c.ts has 300 lines"),
    ]);
    const result = await adoptInWorkspace(big, request());
    if (!result.ok) throw result.error;
    expect(result.value.limitations).toEqual([
      expect.stringContaining("src/c.ts"),
    ]);
    expect(result.value.adopted?.map((a) => a.path)).not.toContain("src/c.ts");
    expect(result.value.adopted?.length).toBeGreaterThan(0);
    expect(result.value.rebuilt).toBeUndefined();
    expect(result.value.phase).not.toBe("complete");
  });

  it("uses the given name and goal", async () => {
    const { context, ledgers } = setup(runner);
    await adoptInWorkspace(
      context,
      request({ name: "Named", goal: "My goal", build: false }),
    );
    const ledger = ledgers.get(WS) as InventionLedger;
    expect([ledger.name, ledger.nodes["1"]?.goal]).toEqual([
      "Named",
      "My goal",
    ]);
  });

  it("previews the layout and writes nothing", async () => {
    const { context, ledgers, write, writeConfig } = setup({}, true);
    const result = await adoptInWorkspace(context, request({ apply: false }));
    if (!result.ok) throw result.error;
    expect(result.value.proposal?.length).toBeGreaterThan(1);
    expect(result.value.adopted?.length).toBeGreaterThan(0);
    expect(result.value.reasons?.[0]).toContain("vitest");
    expect(write).not.toHaveBeenCalled();
    expect(writeConfig).not.toHaveBeenCalled();
    expect(ledgers.size).toBe(0);
  });

  it("detects a missing runner and writes it", async () => {
    const { context, writeConfig } = setup({}, true);
    const result = await adoptInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(writeConfig).toHaveBeenCalledWith(
      WS,
      { test_runner: { command: ["npx", "vitest", "run"] } },
      expect.anything(),
    );
    expect(result.value.reasons?.[0]).toContain("vitest");
    expect(result.value.phase).toBe("complete");
  });

  it("keeps an existing runner", async () => {
    const { context, writeConfig } = setup(runner, true);
    await adoptInWorkspace(context, request({ build: false }));
    expect(writeConfig).not.toHaveBeenCalled();
  });
});

describe("adoptInWorkspace progress", () => {
  it("emits proposed, one adopted per leaf, then building", async () => {
    const { context } = setup(runner);
    const events: InventionProgressEvent[] = [];
    const listening = {
      ...context,
      progress: (e: InventionProgressEvent) => events.push(e),
    };
    const result = await adoptInWorkspace(listening, request());
    if (!result.ok) throw result.error;
    const names = events
      .filter((e) => e.operation === "adopt_invention")
      .map((e) => e.event);
    const leaves = result.value.adopted?.length ?? 0;
    expect(leaves).toBeGreaterThan(0);
    expect(names).toEqual([
      "proposed",
      ...Array.from({ length: leaves }, () => "adopted"),
      "building",
    ]);
    const adopted = events.filter((e) => e.event === "adopted");
    expect(adopted.map((e) => e.done)).toEqual(
      Array.from({ length: leaves }, (_, i) => i + 1),
    );
    for (const e of adopted) expect(e.total).toBe(leaves);
    expect(events.some((e) => e.event === "round")).toBe(true);
  });
});
