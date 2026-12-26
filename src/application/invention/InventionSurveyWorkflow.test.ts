import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const builtLeaf = (id: string, built = true): InventionNode => ({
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
  build: built
    ? {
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
      }
    : null,
});
const fresh = startInvention("Thing", "goal");
const ledger: InventionLedger = {
  ...fresh,
  nodes: {
    "1": fresh.nodes["1"] as InventionNode,
    "1.1": builtLeaf("1.1"),
    "1.2": { ...builtLeaf("1.2", false), decision: null },
    "1.2.1": builtLeaf("1.2.1", false),
    "1.2.2": builtLeaf("1.2.2"),
  },
};
const survivor = { file: "1.1.ts", line: 3, operator: "===->!==" };
const setup = (probe: Partial<InventionBuildProbe> = {}) => {
  const write = vi.fn(async () => ok(null));
  const store: InventionLedgerStore = { read: async () => ok(ledger), write };
  const runTest = vi.fn(async () =>
    ok({ exit_code: 0, duration_ms: 1, timed_out: false, output_tail: "" }),
  );
  const context: InventionServiceContext = {
    store,
    probe: { runTest, ...probe } as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, write };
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
const byFile = (files: readonly string[]) =>
  files[0] === "1.1.ts"
    ? { mutants: 4, killed: 1, survivors: [survivor] }
    : { mutants: 0, killed: 0, survivors: [] };

describe("surveyInWorkspace", () => {
  it("scores every built leaf and briefs only the weak ones", async () => {
    const mutationCheck = vi.fn(async (_r: string, files: readonly string[]) =>
      ok(byFile(files)),
    );
    const { context, write } = setup({ mutationCheck });
    const result = await surveyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.survey).toEqual([
      { node_id: "1.1", mutants: 4, killed: 1, score: 0.25, weak: true },
      { node_id: "1.2.2", mutants: 0, killed: 0, score: null, weak: false },
    ]);
    expect(result.value.briefs).toHaveLength(1);
    expect(mutationCheck).toHaveBeenCalledWith(WS, ["1.1.ts"], ["run", "1.1"], {
      timeoutMs: 300_000,
      maxMutants: 6,
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("leaves ignored survivors out of the score and the briefs", async () => {
    const mutationCheck = vi.fn(async (_r: string, files: readonly string[]) =>
      ok(byFile(files)),
    );
    const { context } = setup({ mutationCheck });
    const ignore = [{ ...survivor, reason: "equivalent mutant" }];
    const result = await surveyInWorkspace(context, request({ ignore }));
    if (!result.ok) throw result.error;
    expect(result.value.survey?.[0]).toEqual({
      node_id: "1.1",
      mutants: 3,
      killed: 1,
      score: 1 / 3,
      weak: true,
    });
    expect(result.value.briefs?.[0]).not.toContain(`:${survivor.line} `);
  });

  it("uses the sandbox root and disposes it, even on failure", async () => {
    const dispose = vi.fn(async () => {});
    const sandbox = vi.fn(async () => ok({ root: "/tmp/box", dispose }));
    const mutationCheck = vi.fn(async (_root: string) => ok(byFile(["x"])));
    const { context } = setup({ mutationCheck, sandbox });
    await surveyInWorkspace(context, request({ isolate: true }));
    expect(sandbox).toHaveBeenCalledTimes(1);
    expect(mutationCheck.mock.calls[0]?.[0]).toBe("/tmp/box");
    expect(dispose).toHaveBeenCalledTimes(1);
    mutationCheck.mockRejectedValueOnce(new Error("boom"));
    const failed = await surveyInWorkspace(context, request({ isolate: true }));
    expect(failed.ok && failed.value.limitations?.[0]).toBe(
      "Node 1.1 could not be surveyed: boom",
    );
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it("refuses isolate without a sandbox and a missing mutationCheck", async () => {
    const mutationCheck = vi.fn(async () => ok(byFile(["x"])));
    const noBox = await surveyInWorkspace(
      setup({ mutationCheck }).context,
      request({ isolate: true }),
    );
    const issue = !noBox.ok && (noBox.error as AnalysisInputError).issues[0];
    expect(issue && issue.path).toEqual(["isolate"]);
    const none = await surveyInWorkspace(setup().context, request());
    expect(!none.ok && none.error).toBeInstanceOf(AnalysisInputError);
  });

  it("names a node that is unknown or has no passing build", async () => {
    const mutationCheck = vi.fn(async () => ok(byFile(["x"])));
    const { context } = setup({ mutationCheck });
    expect(
      (await surveyInWorkspace(context, request({ node_ids: ["9"] }))).ok,
    ).toBe(false);
    const unbuilt = await surveyInWorkspace(
      context,
      request({ node_ids: ["1.2.1"] }),
    );
    expect(
      !unbuilt.ok && (unbuilt.error as AnalysisInputError).userMessage,
    ).toContain("1.2.1");
    expect(mutationCheck).not.toHaveBeenCalled();
  });

  it("gives no score to a node whose tests fail without any mutant", async () => {
    const mutationCheck = vi.fn(
      async (_root: string, files: readonly string[]) => ok(byFile(files)),
    );
    const { context } = setup({
      mutationCheck,
      runTest: async (_root, command) =>
        ok({
          exit_code: command.includes("1.1") ? 1 : 0,
          duration_ms: 1,
          timed_out: false,
          output_tail: "✔ fine\n✖ parses numbers (3ms)\nℹ fail 1",
        }),
    });
    const result = await surveyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.survey?.find((r) => r.node_id === "1.1")).toEqual({
      node_id: "1.1",
      mutants: 0,
      killed: 0,
      score: null,
      weak: true,
    });
    expect(result.value.limitations).toEqual([
      "Node 1.1's tests fail without any mutant, so no score is given; rebuild it first. ✖ parses numbers",
    ]);
    expect(mutationCheck.mock.calls.map((c) => c[1])).not.toContainEqual([
      "1.1.ts",
    ]);
  });
});

describe("surveyInWorkspace failures", () => {
  it("continues past a node whose mutation check fails and reports it", async () => {
    const mutationCheck = vi.fn(
      async (_r: string, files: readonly string[]) => {
        if (files[0] === "1.1.ts")
          return err(
            new AnalysisInputError("survey_invention_tests", {
              userMessage: "The staged files could not be backed up.",
            }),
          );
        return ok(byFile(files));
      },
    );
    const { context, write } = setup({ mutationCheck });
    const append = vi.fn(async () => ok(null));
    (context.store as { appendSurveyRow?: unknown }).appendSurveyRow = append;
    const result = await surveyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.survey).toEqual([
      { node_id: "1.1", mutants: 0, killed: 0, score: null, weak: true },
      { node_id: "1.2.2", mutants: 0, killed: 0, score: null, weak: false },
    ]);
    expect(result.value.limitations).toEqual([
      "Node 1.1 could not be surveyed: The staged files could not be backed up.",
    ]);
    expect(append).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it("continues past a node whose mutation check throws", async () => {
    const mutationCheck = vi.fn(
      async (_r: string, files: readonly string[]) => {
        if (files[0] === "1.2.2.ts") throw new Error("disk full");
        return ok(byFile(files));
      },
    );
    const { context } = setup({ mutationCheck });
    const result = await surveyInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.survey?.map((r) => r.node_id)).toEqual([
      "1.1",
      "1.2.2",
    ]);
    expect(result.value.limitations).toEqual([
      "Node 1.2.2 could not be surveyed: disk full",
    ]);
  });
});
