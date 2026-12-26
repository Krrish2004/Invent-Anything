import { describe, expect, it, vi } from "vitest";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const changed = new Set<string>();
const setup = () => {
  changed.clear();
  const ledgers = new Map<string, InventionLedger>();
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
  };
  const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(
      paths.map((path) => ({
        path,
        sha256: (changed.has(path) ? "b" : "a").repeat(64),
        loc: 5,
      })),
    ),
  );
  const runTest = vi.fn(async () => ok(passRun));
  const probe: InventionBuildProbe = { measure, runTest };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, runTest };
};
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const buildable = (node_id: string) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
});
const split = {
  kind: "decide" as const,
  node_id: "1",
  decision: {
    kind: "split" as const,
    glue: "join",
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  },
};
const submit = (node_id: string, file: string) => ({
  workspace: WS,
  node_id,
  files: [file],
  test_files: [`${file}.test.ts`],
  edited_files: [],
  require_red: false,
  test_command: ["true"],
  timeout_ms: 1000,
});
const builtTree = async () => {
  const state = setup();
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, buildable("1.1"));
  await changeInWorkspace(context, scope, buildable("1.2"));
  for (const [id, file] of [
    ["1.1", "a.ts"],
    ["1.2", "b.ts"],
    ["1", "g.ts"],
  ] as const) {
    const built = await submitBuildInWorkspace(context, submit(id, file));
    expect(built.ok && built.value.build?.passed, id).toBe(true);
  }
  return state;
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    limit: 50,
    require_red: false,
    timeout_ms: 1000,
    concurrency: 1,
    include_unbuilt: false,
    ...over,
  }) as never;

describe("reverifyInWorkspace", () => {
  it("rebuilds stale nodes child before parent", async () => {
    const { context } = await builtTree();
    changed.add("a.ts");
    changed.add("g.ts");
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([
      { node_id: "1.1", passed: true },
      { node_id: "1", passed: true },
    ]);
    expect(result.value.remaining).toEqual([]);
    expect(result.value.phase).toBe("complete");
  });

  it("rebuilds a node once per call even when it stays stale", async () => {
    const { context, runTest } = await builtTree();
    // Every rebuild passes, but the measurement never matches what it recorded.
    let flip = 0;
    const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: (path === "a.ts" ? String(flip++ % 10) : "a").repeat(64),
          loc: 5,
        })),
      ),
    );
    const flaky = { ...context, probe: { ...context.probe, measure } };
    const result = await reverifyInWorkspace(flaky, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1.1", passed: true }]);
    expect(result.value.limitations).toEqual([
      "Node 1.1 passed its rebuild but its files still differ from the recorded build, so IA did not rebuild it again.",
    ]);
    expect(runTest.mock.calls.length).toBeLessThan(5);
  });

  it("stops at the limit and lists what remains", async () => {
    const { context } = await builtTree();
    changed.add("a.ts");
    changed.add("b.ts");
    const result = await reverifyInWorkspace(context, request({ limit: 1 }));
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1.1", passed: true }]);
    expect(result.value.remaining).toEqual(["1.2"]);
  });

  it("stops at a failing build", async () => {
    const { context, runTest } = await builtTree();
    changed.add("a.ts");
    changed.add("b.ts");
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1.1", passed: false }]);
    expect(result.value.remaining).toContain("1.2");
    expect(result.value.limitations).toEqual([
      "Node 1.1's rebuild ran and its tests failed.",
    ]);
  });

  it("names the failing tests of a rebuild that ran and failed", async () => {
    const { context, runTest } = await builtTree();
    changed.add("a.ts");
    const output_tail = "✔ reads (1ms)\n✖ writes (2ms)\n✖ closes (3ms)";
    runTest.mockResolvedValueOnce(
      ok({ ...passRun, exit_code: 1, output_tail }),
    );
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1.1", passed: false }]);
    expect(result.value.limitations).toEqual([
      "Node 1.1's rebuild ran and its tests failed: ✖ writes\n✖ closes",
    ]);
  });

  it("does nothing when nothing is stale", async () => {
    const { context, runTest } = await builtTree();
    runTest.mockClear();
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([]);
    expect(runTest).not.toHaveBeenCalled();
  });

  it("skips ready nodes that were never built", async () => {
    const state = setup();
    const { context } = state;
    await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
    for (const command of [know("1"), split, know("1.1"), know("1.2")])
      await changeInWorkspace(context, scope, command);
    await changeInWorkspace(context, scope, buildable("1.1"));
    await changeInWorkspace(context, scope, buildable("1.2"));
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([]);
    expect(result.value.remaining).toEqual([]);
  });
});

const gate = () => {
  let inFlight = 0;
  let peak = 0;
  let release: () => void = () => undefined;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const run = async () => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    if (inFlight >= 2) release();
    await Promise.race([open, new Promise((done) => setTimeout(done, 150))]);
    inFlight -= 1;
    return ok(passRun);
  };
  return { run, peak: () => peak };
};

describe("reverifyInWorkspace concurrency", () => {
  const staleSiblings = async () => {
    const state = await builtTree();
    changed.add("a.ts");
    changed.add("b.ts");
    return state;
  };

  it("rebuilds independent nodes at once, then their parent", async () => {
    const { context, runTest } = await staleSiblings();
    const barrier = gate();
    runTest.mockImplementation(barrier.run);
    const result = await reverifyInWorkspace(
      context,
      request({ concurrency: 2 }),
    );
    if (!result.ok) throw result.error;
    expect(barrier.peak()).toBe(2);
    const ids = result.value.rebuilt?.map((entry) => entry.node_id);
    expect(ids?.slice(0, 2).sort()).toEqual(["1.1", "1.2"]);
    expect(ids?.[2]).toBe("1");
    expect(result.value.phase).toBe("complete");
  });

  it("runs a runner's exclusive commands one at a time at any concurrency", async () => {
    const { context, runTest } = await staleSiblings();
    const exclusive: InventionServiceContext = {
      ...context,
      store: {
        ...context.store,
        readConfig: async () =>
          ok({ test_runner: { command: ["true"], exclusive: "all" as const } }),
      },
    };
    const barrier = gate();
    runTest.mockImplementation(barrier.run);
    const result = await reverifyInWorkspace(
      exclusive,
      request({ concurrency: 2 }),
    );
    if (!result.ok) throw result.error;
    expect(barrier.peak()).toBe(1);
    expect(result.value.phase).toBe("complete");
  });

  it("runs one at a time at concurrency 1", async () => {
    const { context, runTest } = await staleSiblings();
    const barrier = gate();
    runTest.mockImplementation(barrier.run);
    await reverifyInWorkspace(context, request());
    expect(barrier.peak()).toBe(1);
  });

  it("never takes more than the limit", async () => {
    const { context } = await staleSiblings();
    const result = await reverifyInWorkspace(
      context,
      request({ concurrency: 2, limit: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(1);
  });

  it("reports every failure of a round", async () => {
    const { context, runTest } = await staleSiblings();
    runTest.mockResolvedValue(ok({ ...passRun, exit_code: 1 }));
    const result = await reverifyInWorkspace(
      context,
      request({ concurrency: 2 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(2);
    expect(result.value.limitations).toHaveLength(2);
    expect(result.value.remaining).toEqual(["1.1", "1.2"]);
  });

  it("keeps going past a failure to nodes that do not depend on it", async () => {
    const { context, runTest } = await staleSiblings();
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await reverifyInWorkspace(
      context,
      request({ keep_going: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([
      { node_id: "1.1", passed: false },
      { node_id: "1.2", passed: true },
    ]);
    expect(result.value.limitations).toEqual([
      expect.stringContaining("Node 1.1"),
    ]);
    expect(result.value.remaining).toEqual(["1.1"]);
  });

  it("stops at the first failure without keep_going", async () => {
    const { context, runTest } = await staleSiblings();
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([{ node_id: "1.1", passed: false }]);
    expect(result.value.remaining).toEqual(["1.1", "1.2"]);
  });

  it("keeps a flaky node stale without recording another build", async () => {
    const { context, ledgers, runTest } = await staleSiblings();
    const before = ledgers.get(WS)?.nodes["1.1"]?.build;
    const store: InventionLedgerStore = {
      ...context.store,
      readConfig: async () => ok({ test_limits: {} }),
    };
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await reverifyInWorkspace({ ...context, store }, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([]);
    expect(result.value.remaining).toContain("1.1");
    expect(result.value.limitations).toEqual([
      expect.stringContaining("is flaky"),
    ]);
    expect(ledgers.get(WS)?.nodes["1.1"]?.build).toEqual(before);
  });

  it("isolates red checks only when running concurrently", async () => {
    const { context } = await staleSiblings();
    const sandbox = vi.fn(async () =>
      ok({ root: WS, dispose: async () => undefined }),
    );
    const redCheck = vi.fn(async () => ok({ ...passRun, exit_code: 1 }));
    const probe = { ...context.probe, sandbox, redCheck } as never;
    const wired = { ...context, probe } as InventionServiceContext;
    await reverifyInWorkspace(wired, request({ require_red: true }));
    expect(sandbox).not.toHaveBeenCalled();
    changed.clear();
    await reverifyInWorkspace(
      wired,
      request({ require_red: true, concurrency: 2 }),
    );
    expect(sandbox).toHaveBeenCalled();
  });
});

describe("reverifyInWorkspace include_unbuilt", () => {
  const planned = (node_id: string, file: string) => ({
    ...buildable(node_id),
    decision: { ...buildable(node_id).decision, files: [file] },
  });
  const unbuilt = async () => {
    const state = setup();
    const { context } = state;
    await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
    const none = {
      ...split,
      decision: { ...split.decision, integration: "none" as const },
    };
    for (const command of [know("1"), none, know("1.1"), know("1.2")])
      await changeInWorkspace(context, scope, command);
    await changeInWorkspace(context, scope, planned("1.1", "a.ts"));
    await changeInWorkspace(context, scope, planned("1.2", "b.ts"));
    const wired: InventionServiceContext = {
      ...context,
      store: {
        ...context.store,
        readConfig: async () => ok({ test_runner: { command: ["runner"] } }),
      },
      probe: {
        ...context.probe,
        listTests: async () => ok(["a.test.ts", "b.test.ts"]),
        imports: async () => ok(new Map()),
      },
    };
    return { ...state, context: wired };
  };

  it("leaves never-built nodes alone by default", async () => {
    const { context, runTest } = await unbuilt();
    const result = await reverifyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([]);
    expect(runTest).not.toHaveBeenCalled();
  });

  it("builds them with resolved tests and skips the unintegrated split", async () => {
    const { context, runTest } = await unbuilt();
    const result = await reverifyInWorkspace(
      context,
      request({ include_unbuilt: true, concurrency: 2 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toHaveLength(2);
    expect(result.value.remaining).toEqual([]);
    expect(result.value.phase).toBe("complete");
    const commands = runTest.mock.calls.map((call) => (call as unknown[])[1]);
    expect(commands).toContainEqual(["runner", "a.test.ts"]);
    expect(commands).toContainEqual(["runner", "b.test.ts"]);
  });

  it("reports a leaf with no tests as a refused rebuild", async () => {
    const { context } = await unbuilt();
    const listed = {
      ...context,
      probe: { ...context.probe, listTests: async () => ok(["a.test.ts"]) },
    } as InventionServiceContext;
    const result = await reverifyInWorkspace(
      listed,
      request({ include_unbuilt: true }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([
      { node_id: "1.1", passed: true },
      { node_id: "1.2", passed: false },
    ]);
    expect(result.value.limitations?.[0]).toContain("No tests found");
  });
});

describe("node test_command", () => {
  it("runs a split's own command for its glue build, with no runner config", async () => {
    const { context, runTest } = setup();
    await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
    const booted = {
      ...split,
      decision: {
        ...split.decision,
        integration: "tests" as const,
        test_command: ["boot-test", "--fast"],
      },
    };
    for (const command of [know("1"), booted, know("1.1"), know("1.2")])
      await changeInWorkspace(context, scope, command);
    await changeInWorkspace(context, scope, buildable("1.1"));
    await changeInWorkspace(context, scope, buildable("1.2"));
    for (const [id, file] of [
      ["1.1", "a.ts"],
      ["1.2", "b.ts"],
    ] as const)
      await submitBuildInWorkspace(context, submit(id, file));
    const { test_command: _omitted, ...glue } = submit("1", "g.ts");
    const built = await submitBuildInWorkspace(context, glue);
    expect(built.ok && built.value.build?.passed).toBe(true);
    expect(runTest.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      WS,
      ["boot-test", "--fast"],
    ]);
  });
});

describe("reverifyInWorkspace progress", () => {
  it("emits prerun, round and built events with counts", async () => {
    const { context } = await builtTree();
    changed.add("a.ts");
    changed.add("g.ts");
    const events: InventionProgressEvent[] = [];
    const listening = {
      ...context,
      progress: (e: InventionProgressEvent) => events.push(e),
    };
    const result = await reverifyInWorkspace(listening, request());
    if (!result.ok) throw result.error;
    const seen = events.map(({ event, node_id, done, total }) => [
      event,
      node_id,
      done,
      total,
    ]);
    expect(seen.filter(([event]) => event === "built")).toEqual([
      ["built", "1.1", 1, 2],
      ["built", "1", 2, 2],
    ]);
    expect(seen.filter(([event]) => event === "round")).toEqual([
      ["round", undefined, 1, 2],
      ["round", undefined, 2, 2],
    ]);
    for (const e of events) expect(e.operation).toBe("reverify_invention");
  });
});
