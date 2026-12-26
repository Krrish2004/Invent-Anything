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
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";

const WS = "/work/space";
const leaf = (id: string, testFile: string): InventionNode => ({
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
    test_files: [{ path: testFile, sha256: "a".repeat(64), loc: 1 }],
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
    "1.1": leaf("1.1", "one.test.ts"),
    "1.2": leaf("1.2", "two.test.ts"),
  },
};
const pass = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};

const setup = (changed: readonly string[] | "unknown") => {
  const changedSince = vi.fn(async (_w: string, ref: string) =>
    changed === "unknown"
      ? err(
          new AnalysisInputError("op", {
            userMessage: `git failed: fatal: bad revision '${ref}'`,
          }),
        )
      : ok(changed),
  );
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write: async () => ok(null),
    appendSurveyRow: async () => ok(null),
  };
  const mutationCheck = vi.fn(async () =>
    ok({ mutants: 2, killed: 2, survivors: [] }),
  );
  const runTest = vi.fn(async () => ok(pass));
  const probe = {
    runTest,
    mutationCheck,
    changedSince,
    measure: async (_w: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 1 }))),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, changedSince, runTest };
};
const survey = (over: Record<string, unknown> = {}) =>
  ({
    workspace: WS,
    min_score: 0.6,
    max_mutants: 6,
    isolate: false,
    resume: false,
    concurrency: 1,
    ...over,
  }) as never;
const rows = async (
  context: InventionServiceContext,
  over: Record<string, unknown>,
) => {
  const result = await surveyInWorkspace(context, survey(over));
  if (!result.ok) throw result.error;
  return result.value;
};

describe("survey with changed_since", () => {
  it("selects the leaf whose source file changed", async () => {
    const { context, changedSince } = setup(["1.1.ts", "README.md"]);
    const value = await rows(context, { changed_since: "HEAD~3" });
    expect(value.survey?.map((r) => r.node_id)).toEqual(["1.1"]);
    expect(changedSince).toHaveBeenCalledWith(WS, "HEAD~3", expect.any(String));
  });

  it("selects the leaf whose test file changed or is untracked", async () => {
    const { context } = setup(["two.test.ts"]);
    const value = await rows(context, { changed_since: "main" });
    expect(value.survey?.map((r) => r.node_id)).toEqual(["1.2"]);
  });

  it("unites changed leaves with node_ids, in tree order", async () => {
    const { context } = setup(["1.1.ts"]);
    const value = await rows(context, {
      changed_since: "main",
      node_ids: ["1.2"],
    });
    expect(value.survey?.map((r) => r.node_id)).toEqual(["1.1", "1.2"]);
  });

  it("reports an empty selection with a note, not as invalid input", async () => {
    const { context } = setup(["unrelated.ts"]);
    const value = await rows(context, { changed_since: "abc123" });
    expect(value.survey).toEqual([]);
    expect(value.limitations).toEqual([
      "No leaf's files changed since abc123.",
    ]);
  });

  it("refuses an unknown ref naming it", async () => {
    const { context } = setup("unknown");
    const result = await surveyInWorkspace(
      context,
      survey({ changed_since: "no-such-ref" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    expect((result.error as AnalysisInputError).userMessage).toContain(
      "no-such-ref",
    );
  });
});

const reverify = (over: Record<string, unknown>) =>
  ({
    workspace: WS,
    limit: 50,
    require_red: false,
    timeout_ms: 1000,
    concurrency: 1,
    include_unbuilt: false,
    keep_going: false,
    ...over,
  }) as never;

describe("reverify with changed_since", () => {
  it("reports an empty selection with a note and rebuilds nothing", async () => {
    const { context, runTest } = setup(["unrelated.ts"]);
    const result = await reverifyInWorkspace(
      context,
      reverify({ changed_since: "HEAD" }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.rebuilt).toEqual([]);
    expect(result.value.limitations).toEqual([
      "No leaf's files changed since HEAD.",
    ]);
    expect(runTest).not.toHaveBeenCalled();
  });

  it("refuses an unknown ref and an unknown node", async () => {
    const unknown = setup("unknown");
    const byRef = await reverifyInWorkspace(
      unknown.context,
      reverify({ changed_since: "nope" }),
    );
    expect(byRef.ok).toBe(false);
    const byNode = await reverifyInWorkspace(
      setup([]).context,
      reverify({ node_ids: ["9.9"] }),
    );
    expect(byNode.ok).toBe(false);
  });
});
