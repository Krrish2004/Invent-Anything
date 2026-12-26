import { describe, expect, it, vi } from "vitest";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok } from "../../domain/result.js";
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
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { verifyInWorkspace } from "./InventionVerifyWorkflow.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const request = { workspace: WS } as never;

const setup = (withLog: boolean) => {
  const changed = new Set<string>();
  const scanned: string[] = [];
  const ledgers = new Map<string, InventionLedger>();
  const events: InventionEvent[] = [];
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write: async (ws, ledger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    ...(withLog && {
      appendEvent: async (_ws: string, event: InventionEvent) => {
        events.push(event);
        return ok(null);
      },
      readEvents: async () => ok(events),
    }),
  };
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(
        paths.map((path) => ({
          path,
          sha256: (changed.has(path) ? "b" : "a").repeat(64),
          loc: 5,
        })),
      ),
    runTest: async () =>
      ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
    scanSources: async () => ok(scanned.map((path) => ({ path, loc: 1 }))),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, changed, events, scanned };
};
const builtRoot = async (
  withLog: boolean,
  testCommand: readonly string[] = ["true"],
) => {
  const state = setup(withLog);
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  await changeInWorkspace(context, scope, {
    kind: "record_knowledge",
    node_id: "1",
    knowledge: { what_it_is: "x", what_it_does: "y", sources },
  });
  await changeInWorkspace(context, scope, {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "buildable",
      interface: "i",
      approach: "a",
      test_plan: "t",
      estimated_loc: 5,
      depends_on: [],
    },
  });
  const built = await submitBuildInWorkspace(context, {
    workspace: WS,
    node_id: "1",
    files: ["a.ts"],
    test_files: ["a.test.ts"],
    edited_files: [],
    require_red: false,
    test_command: [...testCommand],
    timeout_ms: 1000,
  } as never);
  expect(built.ok).toBe(true);
  return state;
};

describe("verifyInWorkspace whole_suite", () => {
  const withRunner = async (exit: number) => {
    const state = await builtRoot(true);
    const probe = state.context.probe as { runTest: unknown };
    const runTest = vi.fn(async () =>
      ok({
        exit_code: exit,
        duration_ms: 1,
        timed_out: false,
        output_tail: "FAIL a.test.ts",
      }),
    );
    probe.runTest = runTest;
    (state.context.store as { readConfig?: unknown }).readConfig = async () =>
      ok({ test_runner: { command: ["vitest", "run"] } });
    return { ...state, runTest };
  };

  it("runs nothing by default", async () => {
    const { context, runTest } = await withRunner(1);
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(runTest).not.toHaveBeenCalled();
    expect(result.value.whole_suite).toBeUndefined();
  });

  it("reports a failing whole suite as a problem", async () => {
    const { context, runTest } = await withRunner(1);
    const result = await verifyInWorkspace(context, {
      workspace: WS,
      whole_suite: true,
    } as never);
    if (!result.ok) throw result.error;
    expect(runTest.mock.calls[0]?.slice(0, 2)).toEqual([WS, ["vitest", "run"]]);
    expect(result.value.verification?.ok).toBe(false);
    expect(result.value.verification?.problems).toEqual([
      "The whole test suite failed (1): FAIL a.test.ts",
    ]);
    expect(result.value.whole_suite).toMatchObject({ passed: false });
  });

  it("is ok when the whole suite passes", async () => {
    const { context } = await withRunner(0);
    const result = await verifyInWorkspace(context, {
      workspace: WS,
      whole_suite: true,
    } as never);
    if (!result.ok) throw result.error;
    expect(result.value.verification).toEqual({ ok: true, problems: [] });
    expect(result.value.whole_suite?.passed).toBe(true);
  });
});

describe("verifyInWorkspace", () => {
  it("is ok when nothing changed and the events replay", async () => {
    const { context } = await builtRoot(true);
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification).toEqual({ ok: true, problems: [] });
  });

  it("adds no junit by default and a testsuite with report junit", async () => {
    const { context, changed } = await builtRoot(true);
    const plain = await verifyInWorkspace(context, request);
    if (!plain.ok) throw plain.error;
    expect(plain.value.junit).toBeUndefined();
    changed.add("a.ts");
    const result = await verifyInWorkspace(context, {
      workspace: WS,
      report: "junit",
    } as never);
    if (!result.ok) throw result.error;
    expect(result.value.junit).toContain(
      '<testsuite name="T" tests="2" failures="1">',
    );
    expect(result.value.junit).toContain('<testcase name="digests 1">');
    expect(result.value.junit).toContain('<testcase name="event log replay"/>');
  });

  it("reports a changed file as a problem", async () => {
    const { context, changed } = await builtRoot(true);
    changed.add("a.ts");
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification?.ok).toBe(false);
    expect(result.value.verification?.problems[0]).toContain("Node 1");
    expect(result.value.next.action).toBe("rebuild");
  });

  it("reports a diverging log as a mismatch", async () => {
    const { context, events } = await builtRoot(true);
    events.pop();
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification?.problems).toEqual([
      "The event log does not replay to the ledger",
    ]);
  });

  it("reports an unreadable log as a problem, not a call error", async () => {
    const { context } = await builtRoot(true);
    const unreadable = new AnalysisInputError("verify_invention", {
      userMessage: "Event log line 3 is not JSON.",
    });
    const broken = {
      ...context,
      store: { ...context.store, readEvents: async () => err(unreadable) },
    };
    const result = await verifyInWorkspace(broken, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification).toEqual({
      ok: false,
      problems: ["The event log cannot be read: Event log line 3 is not JSON."],
    });
  });

  it("treats an absent log as no problem", async () => {
    const { context } = await builtRoot(false);
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification?.ok).toBe(true);
  });

  it("lists source files no node owns in a directory with an owned file", async () => {
    const { context, scanned } = await builtRoot(true);
    scanned.push(
      "a.ts",
      "a.test.ts",
      "stray.ts",
      "src/other.ts",
      "node_modules/x/index.js",
      "./extra.js",
    );
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification).toEqual({
      ok: true,
      problems: [],
      unowned_files: ["extra.js", "stray.ts"],
    });
  });

  it("reports an unowned test file but not a file the test command names", async () => {
    const { context, scanned } = await builtRoot(true, [
      "node",
      "./runner.mjs",
      "--quiet",
    ]);
    scanned.push("a.ts", "runner.mjs", "other.test.ts", "stray.ts");
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification?.unowned_files).toEqual([
      "other.test.ts",
      "stray.ts",
    ]);
  });

  it("omits unowned_files when every file is owned", async () => {
    const { context, scanned } = await builtRoot(true);
    scanned.push("a.ts", "a.test.ts");
    const result = await verifyInWorkspace(context, request);
    if (!result.ok) throw result.error;
    expect(result.value.verification).toEqual({ ok: true, problems: [] });
  });

  it("returns the existing error when no invention exists", async () => {
    const { context } = setup(false);
    const result = await verifyInWorkspace(context, request);
    expect(result.ok).toBe(false);
  });
});
