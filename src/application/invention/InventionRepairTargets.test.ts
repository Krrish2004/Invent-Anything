import { describe, expect, it, vi } from "vitest";

import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  INVENTION_LEDGER_FORMAT,
  inventionLedgerSchema,
  type InventionLedger,
  type InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { err, ok, type Result } from "../../domain/result.js";
import type { HardenContext } from "./InventionHardenLeaf.js";
import { previewOf, repairTargetOf } from "./InventionRepairTargets.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const DIGEST = "a".repeat(64);

const leaf = (id: string, file: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "g",
  knowledge: null,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files: [file],
  },
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [{ path: file, sha256: DIGEST, loc: 5 }],
    test_files: [],
    loc: 5,
    test_command: ["run", id],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});

const failedSplit = (id: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "g",
  knowledge: null,
  decision: {
    kind: "split",
    glue: "join",
    integration: "tests",
    test_command: ["glue-test"],
  },
  build: {
    build_id: 1,
    passed: false,
    attempts: 1,
    files: [],
    test_files: [{ path: "t.ts", sha256: DIGEST, loc: 1 }],
    loc: 0,
    test_command: ["glue-test"],
    exit_code: 1,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});

/** A root whose recorded build failed, over the built leaves 1.1 (`a.ts`) and 1.2 (`b.ts`). */
const LEDGER: InventionLedger = inventionLedgerSchema.parse({
  format: INVENTION_LEDGER_FORMAT,
  version: 1,
  name: "T",
  revision: 1,
  nodes: {
    "1": failedSplit("1"),
    "1.1": leaf("1.1", "a.ts"),
    "1.2": leaf("1.2", "b.ts"),
  },
});

const open = (id: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "g",
  knowledge: null,
  decision: null,
  build: null,
});

/** The same failed root over two leaves that are undecided: no built leaf is upstream of it. */
const UNDECIDED: InventionLedger = inventionLedgerSchema.parse({
  format: INVENTION_LEDGER_FORMAT,
  version: 1,
  name: "T",
  revision: 1,
  nodes: { "1": failedSplit("1"), "1.1": open("1.1"), "1.2": open("1.2") },
});

/** One run of a test command, as the probe answers it. */
type RunTest = (
  workspace: string,
  command: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<Result<InventionTestRun, AnalysisError>>;

/** A context whose probe runs the test with `runTest`; only that member is read here. */
const contextWith = (runTest: RunTest): HardenContext =>
  ({
    store: {},
    probe: { runTest },
    queue: new WorkspaceQueue(),
  }) as unknown as HardenContext;

const failing = (output: string) =>
  vi.fn<RunTest>(async () =>
    ok({
      exit_code: 1,
      duration_ms: 1,
      timed_out: false,
      output_tail: output,
    }),
  );

const request = (over: Record<string, unknown> = {}) =>
  repairInventionInputSchema.parse({ workspace: WS, ...over });

const targetOf = async (
  runTest: RunTest,
  at: {
    readonly ledger?: InventionLedger;
    readonly request?: ReturnType<typeof request>;
    readonly node_id: string;
    readonly suspects?: readonly string[];
  },
) =>
  repairTargetOf(
    contextWith(runTest),
    {
      ledger: at.ledger ?? LEDGER,
      request: at.request ?? request(),
      node_id: at.node_id,
      ...(at.suspects !== undefined && { suspects: at.suspects }),
    },
    undefined,
  );

describe("repairTargetOf", () => {
  it("gives a target with the output and the ranked suspects", async () => {
    const runTest = failing("a.ts:3: error: bad token");
    const target = await targetOf(runTest, { node_id: "1" });
    if (!target.ok) throw target.error;
    expect(target.value.failure).toEqual({
      command: ["glue-test"],
      output: "a.ts:3: error: bad token",
    });
    expect(target.value.suspects.map((suspect) => suspect.node_id)).toEqual([
      "1.1",
      "1.2",
    ]);
    expect(target.value.suspects[0]?.why).toContain("the output names a.ts");
    expect(target.value.omitted).toBe(0);
    expect(target.value.nested).toEqual([]);
    expect(target.value.test_files).toEqual(["t.ts"]);
    expect(target.value.require_red).toBe(true);
    expect(target.value.timeout_ms).toBe(300_000);
    expect(runTest).toHaveBeenCalledWith(WS, ["glue-test"], 300_000, undefined);
  });

  it("refuses a node that passes now, for reverify to record", async () => {
    const runTest = vi.fn<RunTest>(async () =>
      ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
    );
    const target = await targetOf(runTest, { node_id: "1" });
    expect(target).toEqual({
      ok: false,
      error: "Node 1 passes now; call reverify_invention to record it.",
    });
  });

  it("runs no test for a change order and keeps its text", async () => {
    const runTest = failing("unused");
    const target = await targetOf(runTest, {
      node_id: "1",
      request: request({ change: "Report the line.", suspects: ["1.2"] }),
    });
    if (!target.ok) throw target.error;
    expect(target.value.failure).toEqual({
      command: ["glue-test"],
      output: "",
      change: "Report the line.",
    });
    expect(target.value.suspects.map((suspect) => suspect.node_id)).toEqual([
      "1.2",
    ]);
    expect(runTest).not.toHaveBeenCalled();
  });

  it("refuses a node that records no test command", async () => {
    const runTest = failing("unused");
    const target = await targetOf(runTest, {
      node_id: "1.1",
      ledger: UNDECIDED,
    });
    expect(target).toEqual({
      ok: false,
      error: "Node 1.1 records no test command.",
    });
    expect(runTest).not.toHaveBeenCalled();
  });

  it("refuses a node with no built leaf upstream to repair", async () => {
    const runTest = failing("integration broke");
    const target = await targetOf(runTest, {
      node_id: "1",
      ledger: UNDECIDED,
    });
    expect(target).toEqual({
      ok: false,
      error: "Node 1 has no built leaf upstream to repair.",
    });
  });

  it("refuses a named suspect that is no built leaf", async () => {
    const runTest = failing("integration broke");
    const target = await targetOf(runTest, {
      node_id: "1",
      suspects: ["1"],
    });
    expect(target).toEqual({
      ok: false,
      error:
        "Node 1 cannot be a suspect: it is not a built leaf at or upstream of node 1.",
    });
  });

  it("skips a timed-out command even with a nonzero exit code", async () => {
    const runTest = vi.fn<RunTest>(async () =>
      ok({
        exit_code: 1,
        duration_ms: 1,
        timed_out: true,
        output_tail: "half a line",
      }),
    );
    const target = await targetOf(runTest, { node_id: "1" });
    expect(target).toEqual(err("Node 1: The test run timed out.\nhalf a line"));
  });

  it("skips a runner error instead of sending it to the builder", async () => {
    const runTest = vi.fn<RunTest>(async () =>
      err(new AnalysisInputError("test", { userMessage: "spawn ENOENT" })),
    );
    const target = await targetOf(runTest, { node_id: "1" });
    expect(target).toEqual(err("Node 1: spawn ENOENT"));
  });

  it("skips a run without an exit status and a cancellation during the run", async () => {
    const run = { duration_ms: 1, timed_out: false, output_tail: "" };
    const interrupted = await targetOf(
      async () => ok({ ...run, exit_code: null }),
      { node_id: "1" },
    );
    expect(interrupted).toEqual(err("Node 1: The test run had no exit code."));
    const controller = new AbortController();
    const cancelled = await repairTargetOf(
      contextWith(async () => {
        controller.abort();
        return ok({ ...run, exit_code: 1 });
      }),
      { ledger: LEDGER, request: request(), node_id: "1" },
      controller.signal,
    );
    expect(cancelled).toEqual(err("Node 1: The test run was cancelled."));
  });
});

describe("previewOf", () => {
  it("gives the command and the ranked suspects of each node with no process", () => {
    const rows = previewOf(LEDGER, request(), ["1", "1.1"]);
    expect(rows).toEqual([
      {
        node_id: "1",
        command: ["glue-test"],
        suspects: ["1.1", "1.2"],
        omitted: 0,
      },
      {
        node_id: "1.1",
        command: ["run", "1.1"],
        suspects: ["1.1"],
        omitted: 0,
      },
    ]);
  });

  it("keeps the named suspects of a change order", () => {
    const rows = previewOf(
      LEDGER,
      request({ change: "Report the line.", suspects: ["1.2"] }),
      ["1"],
    );
    expect(rows).toEqual([
      {
        node_id: "1",
        command: ["glue-test"],
        suspects: ["1.2"],
        omitted: 0,
      },
    ]);
  });

  it("previews a node it cannot rank or find with what it has", () => {
    expect(previewOf(LEDGER, request(), ["9.9"])).toEqual([
      { node_id: "9.9", command: [], suspects: [], omitted: 0 },
    ]);
    expect(previewOf(UNDECIDED, request(), ["1"])).toEqual([
      { node_id: "1", command: ["glue-test"], suspects: [], omitted: 0 },
    ]);
  });
});
