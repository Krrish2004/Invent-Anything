import { describe, expect, it, vi } from "vitest";
import type { InventionNode } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { surveyNode } from "./InventionSurveyNode.js";

const node = (build: unknown): InventionNode =>
  ({
    node_id: "1.2",
    title: "Thing",
    goal: "g",
    knowledge: null,
    decision: null,
    build,
  }) as InventionNode;
const built = node({
  files: [{ path: "src/a.ts" }],
  test_files: [{ path: "tests/x.test.ts" }],
  test_command: ["npm", "test"],
});
const request = {
  workspace: "/ws",
  min_score: 0.6,
  max_mutants: 10,
} as never;
const survivor = {
  file: "src/a.ts",
  line: 3,
  operator: "true->false",
  column: 4,
  original: "true",
  replacement: "false",
};
const emptyRow = {
  node_id: "1.2",
  mutants: 0,
  killed: 0,
  score: null,
  weak: true,
};

const contextOf = (
  options: {
    run?: unknown;
    mutation?: unknown;
    listTests?: unknown;
    testLimits?: object;
  } = {},
) => {
  const runTest = vi.fn(
    async () =>
      options.run ?? ok({ exit_code: 0, timed_out: false, output_tail: "" }),
  );
  const mutationCheck = vi.fn(async () => options.mutation);
  const listTests = vi.fn(async () => options.listTests);
  const context = {
    store: {
      readConfig: async () => ok({ test_limits: options.testLimits }),
    },
    probe: { runTest, mutationCheck, listTests },
  } as unknown as InventionServiceContext;
  return { context, runTest, mutationCheck, listTests };
};

describe("surveyNode", () => {
  it("gives an unbuilt node an empty weak row and no limitation", async () => {
    const { context, runTest } = contextOf();
    const result = await surveyNode(context, request, node(null), {
      root: "/r",
    });
    expect(result).toEqual(
      ok({ row: emptyRow, brief: null, limitations: [], survivors: [] }),
    );
    expect(runTest).not.toHaveBeenCalled();
  });

  it("quotes why the unmutated tests fail and runs no mutants", async () => {
    const { context, mutationCheck } = contextOf({
      run: ok({
        exit_code: 1,
        timed_out: false,
        output_tail: "noise\n FAIL src/a.test.ts > breaks\nmore",
      }),
    });
    const result = await surveyNode(context, request, built, { root: "/r" });
    expect(result).toEqual(
      ok({
        row: emptyRow,
        brief: null,
        limitations: [
          "Node 1.2's tests fail without any mutant, so no score is given; rebuild it first. FAIL src/a.test.ts > breaks",
        ],
        survivors: [],
      }),
    );
    expect(mutationCheck).not.toHaveBeenCalled();
  });

  it("reports a timeout and a run error as the reason", async () => {
    const timed = contextOf({
      run: ok({ exit_code: null, timed_out: true, output_tail: "" }),
    });
    const first = await surveyNode(timed.context, request, built, {
      root: "/r",
    });
    expect(first.ok && first.value.limitations[0]).toContain(
      "rebuild it first. timed out after 300000 ms",
    );
    const broken = contextOf({
      run: err({ message: "m", userMessage: "cannot spawn" }),
    });
    const second = await surveyNode(broken.context, request, built, {
      root: "/r",
    });
    expect(second.ok && second.value.limitations[0]).toContain(
      "rebuild it first. cannot spawn",
    );
  });

  it("returns the run error of a cancelled baseline, not a failing-tests row", async () => {
    const controller = new AbortController();
    const failure = { message: "m", userMessage: "cancelled" };
    const scope = { root: "/r", signal: controller.signal };
    const live = contextOf({ run: err(failure) });
    const before = await surveyNode(live.context, request, built, scope);
    expect(before.ok && before.value.limitations[0]).toContain(
      "rebuild it first. cancelled",
    );
    controller.abort();
    const { context, runTest, mutationCheck } = contextOf({
      run: err(failure),
    });
    const after = await surveyNode(context, request, built, scope);
    expect(after.ok).toBe(false);
    expect(!after.ok && after.error).toBe(failure);
    expect(runTest).toHaveBeenCalledWith(
      "/r",
      ["npm", "test"],
      300_000,
      controller.signal,
    );
    expect(mutationCheck).not.toHaveBeenCalled();
  });

  it("reports a flaky baseline without scoring or mutating the leaf", async () => {
    const { context, runTest, mutationCheck } = contextOf({ testLimits: {} });
    runTest.mockResolvedValueOnce(
      ok({
        exit_code: 1,
        duration_ms: 10,
        timed_out: false,
        output_tail: "fail",
      }),
    );
    const result = await surveyNode(context, request, built, { root: "/r" });
    expect(result.ok && result.value.row).toEqual(emptyRow);
    expect(result.ok && result.value.limitations[0]).toContain("is flaky");
    expect(runTest).toHaveBeenCalledTimes(2);
    expect(mutationCheck).not.toHaveBeenCalled();
  });

  it("does not list workspace tests when no mutant survives", async () => {
    const { context, listTests } = contextOf({
      mutation: ok({ mutants: 4, killed: 4, survivors: [] }),
      listTests: ok(["src/a.test.ts"]),
    });
    const result = await surveyNode(context, request, built, { root: "/r" });
    expect(listTests).not.toHaveBeenCalled();
    expect(result.ok && result.value.row).toMatchObject({
      mutants: 4,
      killed: 4,
      score: 1,
      weak: false,
    });
  });

  it("lists workspace tests for a single survivor and uses them in the brief", async () => {
    const mutation = ok({ mutants: 4, killed: 1, survivors: [survivor] });
    const plain = contextOf({ mutation });
    const listed = contextOf({
      mutation,
      listTests: ok(["src/other.test.ts"]),
    });
    const without = await surveyNode(plain.context, request, built, {
      root: "/r",
    });
    const withTests = await surveyNode(listed.context, request, built, {
      root: "/r",
    });
    expect(listed.listTests).toHaveBeenCalledWith(
      "/ws",
      "survey_invention_tests",
    );
    expect(without.ok && without.value.brief).toContain(
      "Write the new tests in `tests/a.test.ts`.",
    );
    expect(withTests.ok && withTests.value.brief).toContain(
      "Write the new tests in `src/a.test.ts`.",
    );
    expect(withTests.ok && withTests.value.survivors).toEqual([survivor]);
  });

  it("marks survivors pending only when asked to confirm", async () => {
    const mutation = ok({ mutants: 4, killed: 1, survivors: [survivor] });
    const { context } = contextOf({ mutation });
    const result = await surveyNode(context, request, built, {
      root: "/r",
      confirm: true,
    });
    expect(result.ok && result.value.pending?.files).toEqual(["src/a.ts"]);
  });
});
