import { describe, expect, it, vi } from "vitest";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const OPERATION = "survey_invention_tests";
const leaf = (id: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
  },
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [{ path: `${id}.ts`, sha256: "a".repeat(64), loc: 1 }],
    test_files: [],
    loc: 1,
    test_command: ["run", id],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});
const fresh = startInvention("Thing", "goal");
const ledger: InventionLedger = {
  ...fresh,
  nodes: {
    "1": fresh.nodes["1"] as InventionNode,
    "1.1": leaf("1.1"),
    "1.2": leaf("1.2"),
  },
};
const pass = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const fail = { ...pass, exit_code: 1, output_tail: "FAIL a test" };
const good = { mutants: 4, killed: 4, survivors: [] };
const FAILED =
  "Node 1.1's tests fail without any mutant, so no score is given; rebuild it first. FAIL a test";
const PASSED =
  "Node 1.1's baseline failed while surveying with concurrency 2 and passed on a retry on its own.";
const REFUSED = "The staged files could not be backed up.";
const SURVEYED =
  "Node 1.1 could not be surveyed while surveying with concurrency 2 and passed on a retry on its own.";
const NO_COPY = "Could not copy the workspace into a sandbox.";
const survivor = { file: "1.1.ts", line: 3, operator: "===->!==" };
const survived = { mutants: 4, killed: 3, survivors: [survivor] };

/** A runTest whose first `failures` baseline runs of each named node fail; `roots` lists where node 1.1 ran. */
const baselines = (failures: Record<string, number>) => {
  const left = new Map(Object.entries(failures));
  const roots: string[] = [];
  const runTest = async (root: string, command: readonly string[]) => {
    const id = command[1] ?? "";
    if (id === "1.1") roots.push(root);
    const remaining = left.get(id) ?? 0;
    left.set(id, remaining - 1);
    return ok(remaining > 0 ? fail : pass);
  };
  return { runTest, roots };
};

/** A context with a journal, progress events and numbered sandboxes; sandbox call `failingBox` (1-based) is refused. */
const setup = (probe: Partial<InventionBuildProbe> = {}, failingBox = 0) => {
  const appended: InventionSurveyRow[] = [];
  const events: InventionProgressEvent[] = [];
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write: async () => ok(null),
    appendSurveyRow: async (_workspace, row) => {
      appended.push(row);
      return ok(null);
    },
  };
  const dispose = vi.fn(async () => {});
  let boxes = 0;
  const sandbox = vi.fn(async () => {
    boxes += 1;
    return boxes === failingBox
      ? err(new AnalysisInputError(OPERATION, { userMessage: NO_COPY }))
      : ok({ root: `/box/${boxes}`, dispose });
  });
  const context: InventionServiceContext = {
    store,
    probe: {
      runTest: async () => ok(pass),
      sandbox,
      mutationCheck: async () => ok(good),
      ...probe,
    } as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  return { context, appended, events, sandbox, dispose };
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: "/w",
    min_score: 0.6,
    max_mutants: 6,
    isolate: true,
    resume: false,
    concurrency: 2,
    ...over,
  }) as never;
const survey = async (
  context: InventionServiceContext,
  over: Record<string, unknown> = {},
) => {
  const result = await surveyInWorkspace(context, request(over));
  if (!result.ok) throw result.error;
  return result.value;
};

describe("survey retry under load", () => {
  it("scores a node whose baseline failed once and says its retry passed", async () => {
    const { runTest, roots } = baselines({ "1.1": 1 });
    const { context, appended, sandbox, dispose } = setup({ runTest });
    const result = await survey(context);
    expect(result.survey?.map((r) => [r.node_id, r.score])).toEqual([
      ["1.1", 1],
      ["1.2", 1],
    ]);
    expect(result.limitations).toEqual([PASSED]);
    expect(roots).toEqual(["/box/1", "/box/3"]);
    expect(sandbox).toHaveBeenCalledTimes(3);
    expect(dispose).toHaveBeenCalledTimes(3);
    expect(appended.map((row) => row.node_id)).toEqual(["1.2", "1.1"]);
  });

  it("retries a node whose mutation check was refused once and says the survey, not the baseline, failed first", async () => {
    const refused = new AnalysisInputError(OPERATION, { userMessage: REFUSED });
    let refusals = 1;
    const mutationCheck = async (_root: string, files: readonly string[]) =>
      files[0] === "1.1.ts" && refusals-- > 0 ? err(refused) : ok(good);
    const { context, appended, sandbox } = setup({ mutationCheck });
    const result = await survey(context);
    expect(result.survey?.map((r) => [r.node_id, r.score])).toEqual([
      ["1.1", 1],
      ["1.2", 1],
    ]);
    expect(result.limitations).toEqual([SURVEYED]);
    expect(sandbox).toHaveBeenCalledTimes(3);
    expect(appended.map((row) => row.node_id)).toEqual(["1.2", "1.1"]);
  });

  it("notes that the retry also failed, keeping node order, and journals the node once", async () => {
    const { runTest } = baselines({ "1.1": 2 });
    const { context, appended } = setup({ runTest });
    const result = await survey(context);
    expect(result.survey?.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
    expect(result.survey?.[0]?.score).toBeNull();
    expect(result.limitations).toEqual([
      `${FAILED}; a retry on its own also failed`,
    ]);
    expect(appended.map((row) => [row.node_id, row.score])).toEqual([
      ["1.2", 1],
      ["1.1", 0],
    ]);
  });

  it("keeps the first result, says why the retry could not start and journals the node once", async () => {
    const { runTest, roots } = baselines({ "1.1": 1 });
    const { context, appended, events, sandbox } = setup({ runTest }, 3);
    const result = await survey(context);
    expect(sandbox).toHaveBeenCalledTimes(3);
    expect(roots).toEqual(["/box/1"]);
    expect(result.survey?.[0]).toEqual({
      node_id: "1.1",
      mutants: 0,
      killed: 0,
      score: null,
      weak: true,
    });
    expect(result.limitations).toEqual([
      `${FAILED}; a retry on its own could not start: ${NO_COPY}`,
    ]);
    expect(appended.filter((row) => row.node_id === "1.1")).toMatchObject([
      { build_id: 1, mutants: 0, score: 0, weak: true, survivors: [] },
    ]);
    expect(events.at(-1)).toMatchObject({
      event: "surveyed",
      node_id: "1.1",
      done: 2,
      total: 2,
    });
  });

  it("emits started twice and surveyed once for a retried node", async () => {
    const { runTest } = baselines({ "1.1": 1 });
    const { context, events } = setup({ runTest });
    await survey(context);
    expect(events.map((e) => [e.event, e.node_id, e.done, e.total])).toEqual([
      ["started", "1.1", 0, 2],
      ["started", "1.2", 0, 2],
      ["surveyed", "1.2", 1, 2],
      ["started", "1.1", 1, 2],
      ["surveyed", "1.1", 2, 2],
    ]);
  });

  it("makes exactly one attempt at concurrency 1", async () => {
    const { runTest, roots } = baselines({ "1.1": 1 });
    const { context, sandbox } = setup({ runTest });
    const result = await survey(context, { concurrency: 1 });
    expect(roots).toEqual(["/box/1"]);
    expect(sandbox).toHaveBeenCalledTimes(1);
    expect(result.limitations).toEqual([FAILED]);
  });

  it("runs a single pending node alone, with no retry, when the request says concurrency 2", async () => {
    const { runTest, roots } = baselines({ "1.1": 1 });
    const { context, appended, sandbox } = setup({ runTest });
    const result = await survey(context, { node_ids: ["1.1"] });
    expect(roots).toEqual(["/box/1"]);
    expect(sandbox).toHaveBeenCalledTimes(1);
    expect(result.limitations).toEqual([FAILED]);
    expect(appended.map((row) => row.node_id)).toEqual(["1.1"]);
  });
});

describe("survey retry details", () => {
  it("names the workers that really ran when the request asks for more", async () => {
    const { runTest } = baselines({ "1.1": 1 });
    const { context, sandbox } = setup({ runTest });
    const result = await survey(context, { concurrency: 3 });
    expect(result.limitations).toEqual([PASSED]);
    expect(sandbox).toHaveBeenCalledTimes(3);
  });

  it("keeps the retry line when the retried node's survivors are confirmed afterwards", async () => {
    const { runTest } = baselines({ "1.1": 1 });
    const mutationCheck = async (_root: string, files: readonly string[]) =>
      ok(files[0] === "1.1.ts" ? survived : good);
    const confirmMutant = vi.fn(async () => ok({ survived: true }));
    const { context, appended } = setup({
      runTest,
      mutationCheck,
      confirmMutant,
    });
    const result = await survey(context);
    expect(result.limitations).toEqual([PASSED]);
    expect(confirmMutant).toHaveBeenCalledTimes(1);
    expect(appended.filter((row) => row.node_id === "1.1")).toMatchObject([
      { mutants: 4, killed: 3, survivors: [survivor] },
    ]);
  });

  it("leaves an unsurveyed node out of the journal when its retry could not start", async () => {
    const refused = new AnalysisInputError(OPERATION, { userMessage: REFUSED });
    const mutationCheck = async (_root: string, files: readonly string[]) =>
      files[0] === "1.1.ts" ? err(refused) : ok(good);
    const { context, appended, events } = setup({ mutationCheck }, 3);
    const result = await survey(context);
    expect(result.limitations).toEqual([
      `Node 1.1 could not be surveyed: ${REFUSED}; a retry on its own could not start: ${NO_COPY}`,
    ]);
    expect(appended.map((row) => row.node_id)).toEqual(["1.2"]);
    // as at concurrency 1, a node that errored is not journaled and never counts as surveyed
    expect(events.filter((e) => e.event === "surveyed")).toHaveLength(1);
  });
});

describe("survey retry and cancellation", () => {
  const cancelled = new AnalysisCancelledError("submit_invention_build", {
    cause: "stop",
  });
  const run = (context: InventionServiceContext, signal: AbortSignal) =>
    surveyInWorkspace(context, request(), signal);

  it("returns the cancellation of a retry and starts no further retry", async () => {
    const controller = new AbortController();
    let runs = 0;
    // Both baselines fail in the pool; the first retry is cancelled while its tests run.
    const runTest = async () => {
      runs += 1;
      if (runs < 3) return ok(fail);
      controller.abort("stop");
      return err(cancelled);
    };
    const { context, appended, sandbox, dispose } = setup({ runTest });
    const result = await run(context, controller.signal);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe(cancelled);
    expect(runs).toBe(3);
    // the two worker sandboxes and the one cancelled retry, not a second retry
    expect(sandbox).toHaveBeenCalledTimes(3);
    expect(dispose).toHaveBeenCalledTimes(3);
    expect(appended).toEqual([]);
  });

  it("starts no retry when the pool stopped on a cancellation", async () => {
    const controller = new AbortController();
    // Node 1.1 fails its baseline and waits for a retry; node 1.2 is cancelled.
    const runTest = async (_root: string, command: readonly string[]) => {
      if (command[1] === "1.1") return ok(fail);
      controller.abort("stop");
      return err(cancelled);
    };
    const { context, appended, sandbox } = setup({ runTest });
    const result = await run(context, controller.signal);
    expect(!result.ok && result.error).toBe(cancelled);
    expect(sandbox).toHaveBeenCalledTimes(2);
    expect(appended).toEqual([]);
  });

  it("confirms and journals nothing after a cancellation", async () => {
    const controller = new AbortController();
    // Node 1.1 leaves a survivor that waits for its confirmation; node 1.2 is cancelled.
    const runTest = async (_root: string, command: readonly string[]) => {
      if (command[1] === "1.1") return ok(pass);
      controller.abort("stop");
      return err(cancelled);
    };
    const mutationCheck = async () => ok(survived);
    const confirmMutant = vi.fn(async () => ok({ survived: true }));
    const { context, appended } = setup({
      runTest,
      mutationCheck,
      confirmMutant,
    });
    const result = await run(context, controller.signal);
    expect(!result.ok && result.error).toBe(cancelled);
    expect(confirmMutant).not.toHaveBeenCalled();
    expect(appended).toEqual([]);
  });

  it("reports a cancellation seen between two retries without another sandbox", async () => {
    const controller = new AbortController();
    let runs = 0;
    // Both baselines fail in the pool; the cancel arrives while the first retry passes.
    const runTest = async () => {
      runs += 1;
      if (runs < 3) return ok(fail);
      controller.abort("stop");
      return ok(pass);
    };
    const { context, appended, sandbox } = setup({ runTest });
    const result = await run(context, controller.signal);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(!result.ok && result.error.cause).toBe("stop");
    expect(runs).toBe(3);
    expect(sandbox).toHaveBeenCalledTimes(3);
    // the retry that finished before the cancel was seen stays in the journal
    expect(appended.map((row) => row.node_id)).toEqual(["1.1"]);
  });
});
