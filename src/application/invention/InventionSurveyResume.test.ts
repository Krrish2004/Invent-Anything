import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";

const WS = "/work/space";
const leaf = (id: string, buildId = 1): InventionNode => ({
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
    build_id: buildId,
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
const ledgerOf = (buildIds: Record<string, number> = {}): InventionLedger => ({
  ...fresh,
  nodes: {
    "1": fresh.nodes["1"] as InventionNode,
    "1.1": leaf("1.1", buildIds["1.1"] ?? 1),
    "1.2": {
      ...leaf("1.2", 1),
      decision: null,
      build: null,
    },
    "1.2.1": leaf("1.2.1", buildIds["1.2.1"] ?? 1),
    "1.2.2": leaf("1.2.2", buildIds["1.2.2"] ?? 1),
  },
});
const rowOf = (over: Partial<InventionSurveyRow> = {}): InventionSurveyRow => ({
  node_id: "1.1",
  build_id: 1,
  at: "2026-01-01T00:00:00.000Z",
  mutants: 4,
  killed: 1,
  score: 0.25,
  weak: true,
  survivors: [{ file: "1.1.ts", line: 3, operator: "===->!==" }],
  ...over,
});
const noJournalPorts = {
  appendSurveyRow: undefined,
  readSurveyRows: undefined,
} as unknown as Partial<InventionLedgerStore>;
const noReader = {
  readSurveyRows: undefined,
} as unknown as Partial<InventionLedgerStore>;
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));

const setup = (
  opts: {
    journal?: readonly InventionSurveyRow[];
    ledger?: InventionLedger;
    store?: Partial<InventionLedgerStore>;
    probe?: Partial<InventionBuildProbe>;
  } = {},
) => {
  const appended: InventionSurveyRow[] = [];
  const events: InventionProgressEvent[] = [];
  const store: InventionLedgerStore = {
    read: async () => ok(opts.ledger ?? ledgerOf()),
    write: async () => ok(null),
    appendSurveyRow: async (_ws, row) => {
      appended.push(row);
      return ok(null);
    },
    readSurveyRows: async () => ok({ rows: opts.journal ?? [] }),
    ...opts.store,
  };
  const mutationCheck = vi.fn(async () =>
    ok({ mutants: 2, killed: 2, survivors: [] }),
  );
  const context: InventionServiceContext = {
    store,
    probe: {
      runTest: async () =>
        ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
      mutationCheck,
      ...opts.probe,
    } as InventionBuildProbe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  return { context, appended, events, mutationCheck };
};
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    min_score: 0.6,
    max_mutants: 6,
    isolate: false,
    resume: false,
    concurrency: 1,
    ...over,
  }) as never;
const run = async (
  context: InventionServiceContext,
  over: Record<string, unknown> = {},
) => {
  const result = await surveyInWorkspace(context, request(over));
  if (!result.ok) throw result.error;
  return result.value;
};

describe("survey journal", () => {
  it("appends one row per surveyed node, including a failing baseline", async () => {
    const { context, appended } = setup({
      probe: {
        runTest: async (_r: string, command: readonly string[]) =>
          ok({
            exit_code: command.includes("1.2.1") ? 1 : 0,
            duration_ms: 1,
            timed_out: false,
            output_tail: "",
          }),
      },
    });
    await run(context);
    expect(appended.map((r) => r.node_id)).toEqual(["1.1", "1.2.1", "1.2.2"]);
    expect(appended[0]).toMatchObject({
      build_id: 1,
      mutants: 2,
      killed: 2,
      score: 1,
      weak: false,
      survivors: [],
    });
    expect(appended[1]).toMatchObject({ mutants: 0, score: 0, weak: true });
  });

  it("reports a failed or throwing journal write as a limitation", async () => {
    const failing = setup({
      store: {
        appendSurveyRow: async () => err(new Error("disk full") as never),
      },
    });
    const result = await run(failing.context);
    expect(result.survey).toHaveLength(3);
    expect(result.limitations?.[0]).toContain(
      "journal could not record node 1.1",
    );
    const throwing = setup({
      store: {
        appendSurveyRow: async () => {
          throw new Error("EIO");
        },
      },
    });
    const second = await run(throwing.context);
    expect(second.survey).toHaveLength(3);
    expect(second.limitations?.join(" ")).toContain("EIO");
  });

  it("works without journal ports", async () => {
    const { context } = setup({
      store: noJournalPorts,
    });
    expect((await run(context)).survey).toHaveLength(3);
  });

  it("emits started and surveyed events with growing done counts", async () => {
    const { context, events } = setup();
    await run(context);
    expect(events.map((e) => [e.event, e.node_id, e.done, e.total])).toEqual([
      ["started", "1.1", 0, 3],
      ["surveyed", "1.1", 1, 3],
      ["started", "1.2.1", 1, 3],
      ["surveyed", "1.2.1", 2, 3],
      ["started", "1.2.2", 2, 3],
      ["surveyed", "1.2.2", 3, 3],
    ]);
    expect(events[0]?.operation).toBe("survey_invention_tests");
  });
});

describe("survey resume", () => {
  it("skips nodes with a current-build row, keeps them in the result and rebuilds the brief", async () => {
    const { context, appended, mutationCheck, events } = setup({
      journal: [rowOf()],
    });
    const result = await run(context, { resume: true });
    expect(result.survey?.map((r) => r.node_id)).toEqual([
      "1.1",
      "1.2.1",
      "1.2.2",
    ]);
    expect(result.survey?.[0]).toEqual({
      node_id: "1.1",
      mutants: 4,
      killed: 1,
      score: 0.25,
      weak: true,
    });
    expect(result.briefs).toHaveLength(1);
    expect(result.briefs?.[0]).toContain("1.1.ts");
    expect(result.limitations?.join(" ")).toContain("1 node(s) were resumed");
    expect(mutationCheck).toHaveBeenCalledTimes(2);
    expect(appended.map((r) => r.node_id)).toEqual(["1.2.1", "1.2.2"]);
    expect(events[0]).toMatchObject({
      event: "resumed",
      node_id: "1.1",
      done: 1,
    });
  });

  it("surveys again a node whose build changed", async () => {
    const { context, mutationCheck, appended } = setup({
      journal: [rowOf({ build_id: 1 })],
      ledger: ledgerOf({ "1.1": 2 }),
    });
    const result = await run(context, { resume: true });
    expect(mutationCheck).toHaveBeenCalledTimes(3);
    expect(appended[0]).toMatchObject({ node_id: "1.1", build_id: 2 });
    expect(result.survey?.[0]).toMatchObject({ mutants: 2, weak: false });
  });

  it("notes a journaled failing baseline and a row without survivors", async () => {
    const { context } = setup({
      journal: [
        rowOf({ mutants: 0, killed: 0, score: 0, weak: true }),
        {
          ...rowOf({ node_id: "1.2.1" }),
          survivors: undefined,
        } as unknown as InventionSurveyRow,
      ],
    });
    const result = await run(context, { resume: true });
    expect(result.survey?.[0]?.score).toBeNull();
    expect(result.limitations?.join("\n")).toContain(
      "failed without any mutant",
    );
    expect(result.limitations?.join("\n")).toContain("no strengthen brief");
  });

  it("is refused when the store cannot read the journal", async () => {
    const { context } = setup({ store: noReader });
    const refused = await surveyInWorkspace(context, request({ resume: true }));
    expect(!refused.ok && refused.error).toBeInstanceOf(AnalysisInputError);
  });
});

describe("survey concurrency", () => {
  const boxes = () => {
    const dispose = vi.fn(async () => {});
    let n = 0;
    const sandbox = vi.fn(async () => ok({ root: `/box${(n += 1)}`, dispose }));
    return { sandbox, dispose };
  };

  it("uses one sandbox per worker, at most that many at once, in pre-order", async () => {
    const { sandbox, dispose } = boxes();
    let active = 0;
    let peak = 0;
    const mutationCheck = vi.fn(
      async (_r: string, files: readonly string[]) => {
        active += 1;
        peak = Math.max(peak, active);
        await tick();
        if (files[0] === "1.1.ts") await tick();
        active -= 1;
        return ok({ mutants: 2, killed: 2, survivors: [] });
      },
    );
    const { context } = setup({ probe: { sandbox, mutationCheck } });
    const result = await run(context, { isolate: true, concurrency: 2 });
    expect(sandbox).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(peak).toBe(2);
    expect(result.survey?.map((r) => r.node_id)).toEqual([
      "1.1",
      "1.2.1",
      "1.2.2",
    ]);
    const roots = new Set(mutationCheck.mock.calls.map((c) => c[0]));
    expect(roots).toEqual(new Set(["/box1", "/box2"]));
  });

  it("disposes every sandbox when a worker throws and reports the node", async () => {
    const { sandbox, dispose } = boxes();
    const mutationCheck = vi.fn(async () => {
      throw new Error("boom");
    });
    const { context } = setup({ probe: { sandbox, mutationCheck } });
    const result = await surveyInWorkspace(
      context,
      request({ isolate: true, concurrency: 2 }),
    );
    expect(result.ok && result.value.limitations?.[0]).toBe(
      "Node 1.1 could not be surveyed: boom; a retry on its own also failed",
    );
    // the two worker sandboxes plus one fresh sandbox per retried node
    expect(dispose).toHaveBeenCalledTimes(5);
  });

  it("is refused without isolate", async () => {
    const { context, mutationCheck } = setup();
    const refused = await surveyInWorkspace(
      context,
      request({ concurrency: 2 }),
    );
    expect(
      !refused.ok && (refused.error as AnalysisInputError).userMessage,
    ).toContain("isolate");
    expect(mutationCheck).not.toHaveBeenCalled();
  });
});
