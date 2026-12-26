import { describe, expect, it, vi } from "vitest";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { InventionSurveyRow } from "../../domain/invention/inventionSurveyJournal.js";
import { inventionSurveyRowSchema } from "../../domain/invention/inventionSurveyJournal.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";

const WS = "/work/space";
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
const survivors = [
  { file: "1.1.ts", line: 3, operator: "===->!==" },
  { file: "1.1.ts", line: 7, operator: "&&->||" },
];
const idle = () => new Promise((resolve) => setTimeout(resolve, 3));
const request = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    min_score: 0.9,
    max_mutants: 6,
    isolate: true,
    resume: false,
    concurrency: 2,
    ...over,
  }) as never;

const setup = (probe: Partial<InventionBuildProbe>) => {
  const appended: InventionSurveyRow[] = [];
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write: async () => ok(null),
    appendSurveyRow: async (_w: string, row: InventionSurveyRow) => {
      appended.push(row);
      return ok(null);
    },
  };
  let boxes = 0;
  const context: InventionServiceContext = {
    store,
    probe: {
      runTest: async () =>
        ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
      sandbox: async () =>
        ok({ root: `/box/${boxes++}`, dispose: async () => {} }),
      ...probe,
    } as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, appended };
};
const twoSurvivors = async (root: string) => {
  await idle();
  return root === "" ? undefined : ok({ mutants: 4, killed: 2, survivors });
};

describe("confirmed survivors", () => {
  it("counts a confirmed survivor, lists the other as unconfirmed and briefs only the first", async () => {
    const confirmMutant = vi.fn(async (_w: string, mutant: { line: number }) =>
      ok({ survived: mutant.line === 3 }),
    );
    const { context, appended } = setup({
      mutationCheck: async (root: string) =>
        (await twoSurvivors(root)) as never,
      confirmMutant,
    });
    const result = await surveyInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.survey).toEqual([
      {
        node_id: "1.1",
        mutants: 4,
        killed: 3,
        score: 0.75,
        weak: true,
        unconfirmed: [
          {
            ...survivors[1],
            reason: "killed when re-run alone in the workspace",
          },
        ],
      },
    ]);
    expect(result.value.briefs).toHaveLength(1);
    expect(result.value.briefs?.[0]).toContain("1.1.ts:3");
    expect(result.value.briefs?.[0]).not.toContain("1.1.ts:7");
    expect(confirmMutant.mock.calls.every((c) => c[0] === WS)).toBe(true);
    expect(appended[0]?.survivors).toEqual([survivors[0]]);
    expect(appended[0]?.unconfirmed).toHaveLength(1);
    expect(inventionSurveyRowSchema.safeParse(appended[0]).success).toBe(true);
  });

  it("never overlaps confirmations, and runs them after all workers finish", async () => {
    let active = 0;
    let peak = 0;
    let checking = 0;
    let overlapWithCheck = false;
    const confirmMutant = vi.fn(async () => {
      active += 1;
      peak = Math.max(peak, active);
      if (checking > 0) overlapWithCheck = true;
      await idle();
      active -= 1;
      return ok({ survived: true });
    });
    const { context } = setup({
      mutationCheck: async (root: string) => {
        checking += 1;
        const out = await twoSurvivors(root);
        checking -= 1;
        return out as never;
      },
      confirmMutant,
    });
    const result = await surveyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(confirmMutant).toHaveBeenCalledTimes(4);
    expect(peak).toBe(1);
    expect(overlapWithCheck).toBe(false);
    expect(result.value.survey?.every((r) => r.unconfirmed === undefined)).toBe(
      true,
    );
  });

  it("keeps a survivor whose confirmation cannot run and says so", async () => {
    const confirmMutant = vi.fn(async () =>
      err(
        new AnalysisInputError("survey_invention_tests", {
          userMessage: "nope",
        }),
      ),
    );
    const { context } = setup({
      mutationCheck: async (root: string) =>
        (await twoSurvivors(root)) as never,
      confirmMutant,
    });
    const result = await surveyInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.survey?.[0]?.killed).toBe(2);
    expect(result.value.limitations?.join(" ")).toContain(
      "could not be confirmed",
    );
  });

  it("does not confirm without isolation", async () => {
    const confirmMutant = vi.fn(async () => ok({ survived: false }));
    const { context } = setup({
      mutationCheck: async (root: string) =>
        (await twoSurvivors(root)) as never,
      confirmMutant,
    });
    await surveyInWorkspace(
      context,
      request({ isolate: false, concurrency: 1, node_ids: ["1.1"] }),
    );
    expect(confirmMutant).not.toHaveBeenCalled();
  });

  it("resumes an old row without unconfirmed and a new row with it", async () => {
    const base = {
      node_id: "1.1",
      build_id: 1,
      at: "2026-01-01T00:00:00Z",
      mutants: 4,
      killed: 3,
      score: 0.75,
      weak: true,
      survivors: [survivors[0]],
    };
    const old = inventionSurveyRowSchema.parse(base);
    const rich = inventionSurveyRowSchema.parse({
      ...base,
      unconfirmed: [
        {
          ...survivors[1],
          reason: "killed when re-run alone in the workspace",
        },
      ],
    });
    for (const [row, expected] of [
      [old, false],
      [rich, true],
    ] as const) {
      const { context } = setup({ mutationCheck: vi.fn() as never });
      const readSurveyRows = async () => ok({ rows: [row] });
      const resumable = {
        ...context,
        store: { ...context.store, readSurveyRows },
      } as InventionServiceContext;
      const result = await surveyInWorkspace(
        resumable,
        request({ resume: true, node_ids: ["1.1"] }),
      );
      if (!result.ok) throw result.error;
      expect(result.value.survey?.[0]?.unconfirmed !== undefined).toBe(
        expected,
      );
      expect(result.value.briefs).toHaveLength(1);
    }
  });
});

describe("exact survivors through the survey", () => {
  const sites = [
    {
      file: "1.1.ts",
      line: 3,
      operator: "n->n+1",
      column: 16,
      original: "1",
      replacement: "1 + 1",
    },
    {
      file: "1.1.ts",
      line: 3,
      operator: "n->n+1",
      column: 23,
      original: "4000",
      replacement: "4000 + 1",
    },
  ];
  const check =
    (list: readonly object[]) =>
    async (_root: string): Promise<never> => {
      await idle();
      return ok({ mutants: 4, killed: 2, survivors: list }) as never;
    };

  it("keeps two survivors of one line apart in the row and the brief, and confirms the exact column", async () => {
    const confirmMutant = vi.fn(async (_w: string, m: { column?: number }) =>
      ok({ survived: m.column === 23 }),
    );
    const { context, appended } = setup({
      mutationCheck: check(sites),
      confirmMutant,
    });
    const result = await surveyInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(confirmMutant.mock.calls.map((c) => c[1])).toEqual([
      { file: "1.1.ts", line: 3, operator: "n->n+1", column: 16 },
      { file: "1.1.ts", line: 3, operator: "n->n+1", column: 23 },
    ]);
    expect(appended[0]?.survivors).toEqual([sites[1]]);
    expect(appended[0]?.unconfirmed).toEqual([
      { ...sites[0], reason: "killed when re-run alone in the workspace" },
    ]);
    expect(result.value.survey?.[0]?.unconfirmed?.[0]?.column).toBe(16);
    expect(result.value.briefs?.[0]).toContain("1.1.ts:3:23");
    expect(result.value.briefs?.[0]).not.toContain("1.1.ts:3:16");
  });

  it("confirms an old survivor without a column on the whole line", async () => {
    const confirmMutant = vi.fn(async (_w: string, _m: object) =>
      ok({ survived: true }),
    );
    const { context } = setup({
      mutationCheck: check([{ file: "1.1.ts", line: 3, operator: "n->n+1" }]),
      confirmMutant,
    });
    await surveyInWorkspace(context, request({ node_ids: ["1.1"] }));
    expect(confirmMutant.mock.calls[0]?.[1]).toEqual({
      file: "1.1.ts",
      line: 3,
      operator: "n->n+1",
    });
  });

  it("ignores one site by column and leaves the other", async () => {
    const { context, appended } = setup({ mutationCheck: check(sites) });
    const ignore = [
      {
        file: "1.1.ts",
        line: 3,
        operator: "n->n+1",
        column: 16,
        reason: "equivalent",
      },
    ];
    const result = await surveyInWorkspace(
      context,
      request({ node_ids: ["1.1"], ignore, concurrency: 1, isolate: false }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.survey?.[0]?.mutants).toBe(3);
    expect(appended[0]?.survivors).toEqual([sites[1]]);
  });
});
