import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  defectId,
  type DefectRow,
} from "../../domain/invention/inventionDefects.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { inspectInventionInputSchema } from "../../domain/invention/inventionRequests.js";
import {
  inventionResultSchema,
  type InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { inspectInWorkspace } from "./InventionInspectWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const setup = () => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
  };
  const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
  );
  const runTest = vi.fn(async () => ok(passRun));
  const probe: InventionBuildProbe = { measure, runTest };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, measure, runTest };
};
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const buildable = (node_id: string, depends_on: string[] = []) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on,
  },
});
const accepted = (result: { ok: boolean; error?: unknown }) =>
  expect(result.ok, String(result.error)).toBe(true);
const rootLeaf = async () => {
  const state = setup();
  await startInWorkspace(state.context, {
    workspace: WS,
    name: "T",
    goal: "g",
  });
  accepted(await changeInWorkspace(state.context, scope, know("1")));
  accepted(await changeInWorkspace(state.context, scope, buildable("1")));
  return state;
};
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("inspectInWorkspace history", () => {
  const event = (revision: number): InventionEvent => ({
    revision,
    at: "2026-01-01T00:00:00Z",
    operation: "op",
    command: { kind: "record_build", node_id: "1", outcome: {} as never },
  });
  const history = {
    workspace: WS,
    view: "history" as const,
    verify_files: false,
  };

  it("returns events from readEvents, newest last, limited", async () => {
    const { context } = await rootLeaf();
    const readEvents = vi.fn(async () => ok([event(1), event(2), event(3)]));
    const withLog = { ...context, store: { ...context.store, readEvents } };
    const result = await inspectInWorkspace(withLog, { ...history, limit: 2 });
    expect(result.ok && result.value.events?.map((e) => e.revision)).toEqual([
      2, 3,
    ]);
    expect(readEvents).toHaveBeenCalledWith(WS, "inspect_invention");
  });

  it("refuses history when the store keeps no event log", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, { ...history, limit: 50 });
    expect(result.ok).toBe(false);
    expect(message(result)).toContain("no event log");
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisInputError);
    expect((error as AnalysisInputError).issues?.[0]?.path).toEqual(["view"]);
  });
});

describe("inspectInWorkspace", () => {
  it("returns the summary of a started invention", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, {
      workspace: WS,
      view: "summary",
      verify_files: false,
      limit: 50,
    });
    expect(result.ok && result.value.rows).toBeUndefined();
  });

  it("maps an unknown node to an input error", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, {
      workspace: WS,
      view: "node",
      node_id: "9",
      verify_files: false,
      limit: 50,
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error).toBeInstanceOf(
      AnalysisInputError,
    );
  });

  it("refuses a workspace without an invention", async () => {
    const { context } = setup();
    const result = await inspectInWorkspace(context, {
      workspace: WS,
      view: "summary",
      verify_files: false,
      limit: 50,
    });
    expect(message(result)).toContain("start_invention");
  });
});

describe("inspectInWorkspace defects", () => {
  const request = () =>
    inspectInventionInputSchema.parse({ workspace: WS, view: "defects" });

  it("reports only open cases and accepts a read-only defect port", async () => {
    const row = (path: string, state: DefectRow["state"]): DefectRow => ({
      at: "2026-01-01T00:00:00Z",
      id: defectId("diff", path),
      case: path,
      finder: "diff",
      kind: "output",
      state,
    });
    const first = row("a.c", "open");
    const readDefects = vi.fn(async () =>
      ok({
        rows: [row("long-name.c", "open"), first, row("fixed.c", "closed")],
      }),
    );
    const { context, write } = await rootLeaf();
    write.mockClear();
    const result = await inspectInWorkspace(
      { ...context, store: { ...context.store, readDefects } },
      request(),
    );
    if (!result.ok) throw result.error;
    const { defects } = inventionResultSchema.parse(result.value);
    expect(defects).toMatchObject({
      open: 2,
      group_count: 1,
      groups: [{ cases: 2, first }],
    });
    expect(defects?.lines).toHaveLength(2);
    expect(readDefects).toHaveBeenCalledWith(WS, "inspect_invention");
    expect(write).not.toHaveBeenCalled();
  });

  it("returns an empty view for a store without a defect port", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, request());
    expect(result.ok && result.value.defects).toEqual({
      open: 0,
      lines: [],
      group_count: 0,
      groups: [],
    });
  });
});

describe("inspectInWorkspace claims and report", () => {
  const claim = {
    node_id: "1",
    agent: "a",
    claimed_at: "2026-01-01T00:00:00Z",
    expires_at: "2999-01-01T00:00:00Z",
  };

  it("reads claims through store.readClaims", async () => {
    const { context } = await rootLeaf();
    const readClaims = vi.fn(async () => ok([claim]));
    const withClaims = { ...context, store: { ...context.store, readClaims } };
    const result = await inspectInWorkspace(withClaims, {
      workspace: WS,
      view: "claims",
      verify_files: false,
      limit: 50,
    });
    expect(result.ok && result.value.claims).toEqual([claim]);
    expect(readClaims).toHaveBeenCalledWith(WS, "inspect_invention");
  });

  it("refuses the claims view without readClaims", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, {
      workspace: WS,
      view: "claims",
      verify_files: false,
      limit: 50,
    });
    expect(result.ok).toBe(false);
    const error = result.ok ? undefined : result.error;
    expect(error).toBeInstanceOf(AnalysisInputError);
    expect((error as AnalysisInputError).issues?.[0]?.path).toEqual(["view"]);
  });

  it("report includes history when the store keeps events, else still works", async () => {
    const { context } = await rootLeaf();
    const request = {
      workspace: WS,
      view: "report" as const,
      verify_files: false,
      limit: 50,
    };
    const plain = await inspectInWorkspace(context, request);
    expect(plain.ok && plain.value.report).not.toContain("## History");
    const readEvents = vi.fn(async () => ok<InventionEvent[]>([]));
    const withLog = { ...context, store: { ...context.store, readEvents } };
    const logged = await inspectInWorkspace(withLog, request);
    expect(readEvents).toHaveBeenCalled();
    expect(logged.ok && logged.value.report).toContain("## History");
  });

  it("waves works without any optional port", async () => {
    const { context } = await rootLeaf();
    const result = await inspectInWorkspace(context, {
      workspace: WS,
      view: "waves",
      verify_files: false,
      limit: 50,
    });
    expect(result.ok && result.value.waves).toBeDefined();
  });
});
