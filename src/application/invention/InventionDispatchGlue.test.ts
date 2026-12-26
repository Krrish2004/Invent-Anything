import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import {
  INVENTION_LEDGER_FORMAT,
  inventionLedgerSchema,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import type { InventionNextAction } from "../../domain/invention/inventionNextAction.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { reverifyInventionInputSchema } from "../../domain/invention/inventionReverifyRequests.js";
import { err, ok } from "../../domain/result.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  dispatchGlue,
  glueCount,
  glueStep,
  nextAfterGlueFailure,
} from "./InventionDispatchGlue.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import { dispatchInWorkspace } from "./InventionDispatchWorkflow.js";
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

type Command = Parameters<typeof changeInWorkspace>[2];

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const run = (exit_code: number): InventionTestRun => ({
  exit_code,
  duration_ms: 1,
  timed_out: false,
  output_tail: exit_code === 0 ? "" : "glue broke",
});
const know = (node_id: string): Command => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const leaf = (
  node_id: string,
  files: string[],
  depends_on: string[] = [],
): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on,
    files,
  },
});
const split = (
  node_id: string,
  integration: "none" | "tests" | undefined,
  test_command?: string[],
): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "split",
    glue: "join",
    ...(integration !== undefined && { integration }),
    ...(test_command !== undefined && { test_command }),
    children: [
      { title: `Reader ${node_id}`, goal: `read ${node_id}` },
      { title: `Writer ${node_id}`, goal: `write ${node_id}` },
    ],
  },
});

/** A root over a split over two leaves (1 > 1.1 > 1.1.1, 1.1.2) and a leaf 1.2; both splits run `glue-test`. */
const CHAIN: Command[] = [
  know("1"),
  split("1", "tests", ["glue-test"]),
  know("1.1"),
  split("1.1", "tests", ["glue-test"]),
  know("1.2"),
  leaf("1.2", ["c.ts"]),
  know("1.1.1"),
  leaf("1.1.1", ["a.ts"]),
  know("1.1.2"),
  leaf("1.1.2", ["b.ts"]),
];
const LEFT = split("1.1", "tests", ["glue-test", "left"]);
const RIGHT = split("1.2", "tests", ["glue-test", "right"]);

/** Two sibling splits, 1.1 over a.ts and b.ts and 1.2 over c.ts and d.ts, under a root that needs no build. */
const pair = (first: Command, second: Command): Command[] => [
  know("1"),
  split("1", "none"),
  know("1.1"),
  first,
  know("1.2"),
  second,
  know("1.1.1"),
  leaf("1.1.1", ["a.ts"]),
  know("1.1.2"),
  leaf("1.1.2", ["b.ts"]),
  know("1.2.1"),
  leaf("1.2.1", ["c.ts"]),
  know("1.2.2"),
  leaf("1.2.2", ["d.ts"]),
];

/**
 * A root that needs no build over split 1.1 (a.ts and b.ts, run by `glue-test`) and leaf 1.2, which
 * depends on that split: the leaf is ready only after the glue build, and nothing tests the two
 * parts together.
 */
const SEQUEL: Command[] = [
  know("1"),
  split("1", "none"),
  know("1.1"),
  split("1.1", "tests", ["glue-test"]),
  know("1.2"),
  leaf("1.2", ["c.ts"], ["1.1"]),
  know("1.1.1"),
  leaf("1.1.1", ["a.ts"]),
  know("1.1.2"),
  leaf("1.1.2", ["b.ts"]),
];

/**
 * The tree (CHAIN unless given) in a fake workspace where builders pass and every `glue-test`
 * command exits with `glue.exit`, read at each run so a test may change it. While `glue.missing`
 * is true the builder command cannot be spawned. A path in `glue.changed` measures with another
 * digest than before, as a file edited on disk does. `glueRuns` lists the glue commands run;
 * `calls` counts ledger reads and test listings.
 */
const setup = async (glue: {
  exit: number;
  tree?: Command[];
  missing?: boolean;
  changed?: Set<string>;
}) => {
  const ledgers = new Map<string, InventionLedger>();
  let claims: InventionClaim[] = [];
  const glueRuns: string[] = [];
  const calls = { read: 0, listTests: 0 };
  const digest = (path: string): string =>
    (glue.changed?.has(path) === true ? "b" : "a").repeat(64);
  const store = {
    read: async (ws: string) => {
      calls.read += 1;
      return ok(ledgers.get(ws) ?? null);
    },
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () =>
      ok({
        // Count glue passes independently of a failing command's flake retries.
        test_limits: { retries: 0 },
        test_runner: { command: ["vitest", "run"] },
        builder: {
          command: ["builder", "--brief"],
          concurrency: 1,
          timeout_ms: 1000,
          attempts: 1,
        },
      }),
    readClaims: async () => ok(claims),
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      claims = [...next];
      return ok(null);
    },
    writeBrief: async (_ws: string, id: string) => ok(`/briefs/${id}.md`),
    takeRunCost: async () => ok(null),
  } as unknown as InventionLedgerStore;
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: digest(path), loc: 5 }))),
    runTest: async (_ws: string, command: readonly string[]) => {
      if (command[0] === "builder" && glue.missing === true)
        return err(
          new AnalysisInputError("test", { userMessage: "spawn ENOENT" }),
        );
      if (command[0] === "glue-test") glueRuns.push(command.join(" "));
      return ok(run(command[0] === "glue-test" ? glue.exit : 0));
    },
    redCheck: async () => ok(run(1)),
    listTests: async () => {
      calls.listTests += 1;
      return ok(["a.test.ts", "b.test.ts", "c.test.ts", "d.test.ts"]);
    },
    listFiles: async () => ok([]),
    removeFiles: async () => ok([]),
    imports: async () => ok(new Map<string, readonly string[]>()),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of glue.tree ?? CHAIN) {
    const changed = await changeInWorkspace(context, scope, command);
    if (!changed.ok)
      throw new Error(JSON.stringify([command, changed.error.userMessage]));
  }
  return { context, glue, glueRuns, ledgers, calls };
};

const request = (over: Record<string, unknown> = {}) =>
  ({ workspace: WS, apply: true, limit: 50, ...over }) as never;

/** The pair tree with its four leaves built by dispatch and no glue run yet. */
const builtPair = async (first: Command, second: Command) => {
  const state = await setup({ exit: 0, tree: pair(first, second) });
  const leaves = await dispatchInWorkspace(
    state.context,
    request({ node_ids: ["1.1.1", "1.1.2", "1.2.1", "1.2.2"] }),
  );
  if (!leaves.ok) throw leaves.error;
  expect(leaves.value.dispatched?.filter((d) => d.passed)).toHaveLength(4);
  expect(state.glueRuns).toEqual([]);
  return state;
};

/**
 * `count` splits with integration tests, in breadth-first order, over atomic-fact leaves. The
 * node `undecided`, when given, has no decision yet, so the decomposition is open.
 */
const wideLedger = (count: number, undecided?: string): InventionLedger => {
  const ids = ["1"];
  for (let at = 0; at < count; at += 1) {
    const id = ids[at] ?? "";
    ids.push(`${id}.1`, `${id}.2`);
  }
  const glued = {
    kind: "split",
    glue: "join",
    integration: "tests",
    test_command: ["glue-test"],
  };
  const fact = { kind: "atomic_fact", statement: "holds", sources };
  const decisionAt = (node_id: string, index: number) => {
    if (node_id === undecided) return null;
    return index < count ? glued : fact;
  };
  return inventionLedgerSchema.parse({
    format: INVENTION_LEDGER_FORMAT,
    version: 1,
    name: "Wide",
    revision: 1,
    nodes: Object.fromEntries(
      ids.map((node_id, index) => [
        node_id,
        {
          node_id,
          title: `Node ${node_id}`,
          goal: "g",
          knowledge,
          decision: decisionAt(node_id, index),
          build: null,
        },
      ]),
    ),
  });
};

const passedRow = (node_id: string): LeafOutcome => ({
  node_id,
  attempts: 1,
  passed: true,
  glue: true,
});
const failedRow = (node_id: string): LeafOutcome => ({
  node_id,
  attempts: 1,
  passed: false,
  glue: true,
  reason: `Node ${node_id}'s rebuild ran and its tests failed: glue broke`,
});

describe("dispatchInWorkspace glue", () => {
  it("builds the ready splits up to the root in one call", async () => {
    const { context, glueRuns } = await setup({ exit: 0 });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const glued = (result.value.dispatched ?? []).filter((d) => d.glue);
    expect(glued.map((d) => [d.node_id, d.passed])).toEqual([
      ["1.1", true],
      ["1", true],
    ]);
    expect(glueRuns).toHaveLength(2);
    expect(result.value.phase).toBe("complete");
    expect(result.value.next.action).toBe("complete");
  });

  it("reports a split whose glue test fails with passed false and the reason", async () => {
    const { context, glueRuns, ledgers } = await setup({ exit: 1 });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const failed = (result.value.dispatched ?? []).filter((d) => d.glue);
    expect(failed).toEqual([failedRow("1.1")]);
    expect(glueRuns).toEqual(["glue-test"]);
    expect(result.value.phase).not.toBe("complete");
    // The failed build was recorded, and the result is read after it.
    expect(result.value.revision).toBe(ledgers.get(WS)?.revision);
    const { next } = result.value;
    expect(next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(next.guidance).not.toContain("submit_invention_build");
  });

  it("builds only the named splits when node_ids is given", async () => {
    const { context } = await setup({ exit: 0 });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1.1", "1.1.2", "1.1"] }),
    );
    if (!result.ok) throw result.error;
    const glued = (result.value.dispatched ?? []).filter((d) => d.glue);
    expect(glued.map((d) => d.node_id)).toEqual(["1.1"]);
  });

  it("builds no glue without apply", async () => {
    const { context, glueRuns } = await setup({ exit: 0 });
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    if (!result.ok) throw result.error;
    expect(glueRuns).toHaveLength(0);
    expect((result.value.dispatched ?? []).some((d) => d.glue)).toBe(false);
  });
});

describe("dispatchInWorkspace glue, the limit and the limitations", () => {
  it("never lets leaves and glued splits together pass the limit", async () => {
    const { context, glueRuns } = await setup({ exit: 0, tree: SEQUEL });
    const first = await dispatchInWorkspace(context, request({ limit: 3 }));
    if (!first.ok) throw first.error;
    // Two leaves and their split fill the limit, so the leaf that split readied waits.
    expect(first.value.dispatched?.map((d) => d.node_id)).toEqual([
      "1.1.1",
      "1.1.2",
      "1.1",
    ]);
    expect(first.value.ready_to_build).toEqual(["1.2"]);
    expect(glueRuns).toEqual(["glue-test"]);
    const second = await dispatchInWorkspace(context, request({ limit: 3 }));
    if (!second.ok) throw second.error;
    expect(second.value.dispatched?.map((d) => d.node_id)).toEqual(["1.2"]);
    expect(second.value.phase).toBe("complete");
  });

  it("builds no glue after a builder that could not start", async () => {
    const state = await setup({ exit: 0, tree: pair(LEFT, RIGHT) });
    const { context, glue, glueRuns } = state;
    const left = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1.1", "1.1.2"] }),
    );
    if (!left.ok) throw left.error;
    expect(left.value.ready_to_build).toContain("1.1");
    glue.missing = true;
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    // Split 1.1 is ready, but the call ends at the builder that could not start.
    expect(result.value.dispatched).toEqual([
      expect.objectContaining({ node_id: "1.2.1", not_started: true }),
    ]);
    expect(glueRuns).toEqual([]);
    expect(result.value.limitations).toEqual([
      expect.stringContaining("the builder could not start"),
    ]);
  });

  it("lists the tree's end-to-end gap in the limitations of an apply call", async () => {
    const { context } = await setup({ exit: 0, tree: SEQUEL });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.phase).toBe("complete");
    expect(result.value.limitations).toEqual([
      expect.stringContaining("nothing tests the two together"),
    ]);
  });

  it("counts the glued split in the progress total of the leaf it readied", async () => {
    const { context } = await setup({ exit: 0, tree: SEQUEL });
    const events: InventionProgressEvent[] = [];
    const result = await dispatchInWorkspace(
      { ...context, progress: (event) => events.push(event) },
      request(),
    );
    if (!result.ok) throw result.error;
    const counts = events
      .filter((e) => e.operation === "dispatch_invention")
      .filter((e) => e.node_id === "1.2")
      .map((e) => [e.done, e.total]);
    // Leaf 1.2 starts and ends after two leaves and their split: three rows done, of four.
    expect(counts).toEqual([
      [3, 4],
      [3, 4],
    ]);
  });
});

describe("dispatchInWorkspace glue after a built part changed on disk", () => {
  /** What the limitation tells the caller to do first: a plain reverify call. */
  const reverify = async (context: InventionServiceContext) => {
    const rebuilt = await reverifyInWorkspace(
      context,
      reverifyInventionInputSchema.parse({ workspace: WS }),
    );
    if (!rebuilt.ok) throw rebuilt.error;
    return rebuilt.value;
  };

  it("names a split it could not rebuild, and reverify then rebuilds the part and the split", async () => {
    const { context, glue, glueRuns } = await builtPair(LEFT, RIGHT);
    glue.exit = 1;
    const failed = await dispatchInWorkspace(context, request());
    if (!failed.ok) throw failed.error;
    expect(failed.value.dispatched).toEqual([
      failedRow("1.1"),
      failedRow("1.2"),
    ]);
    glue.exit = 0;
    glue.changed = new Set(["a.ts"]);
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    // Leaf 1.1.1 differs from its build, so split 1.1 waits in reverify and only 1.2 is rebuilt.
    expect(result.value.dispatched).toEqual([passedRow("1.2")]);
    expect(result.value.limitations).toEqual([
      expect.stringMatching(/^Split 1\.1 was not rebuilt: /u),
    ]);
    expect(glueRuns).toEqual([
      "glue-test left",
      "glue-test right",
      "glue-test right",
    ]);
    const { next } = result.value;
    expect(next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(next.guidance).toContain("Call reverify_invention, which rebuilds");
    expect(next.guidance).not.toContain("submit_invention_build");
    const rebuilt = await reverify(context);
    expect(rebuilt.rebuilt).toEqual([
      { node_id: "1.1.1", passed: true },
      { node_id: "1.1", passed: true },
    ]);
    expect(rebuilt.phase).toBe("complete");
  });

  it("names a never-built split, and reverify then dispatch build the part and the split", async () => {
    const { context, glue, glueRuns } = await builtPair(LEFT, RIGHT);
    glue.changed = new Set(["a.ts"]);
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([passedRow("1.2")]);
    expect(result.value.limitations).toEqual([
      expect.stringMatching(/^Split 1\.1 was not built: /u),
    ]);
    expect(glueRuns).toEqual(["glue-test right"]);
    const { next } = result.value;
    expect(next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(next.guidance).toContain("then call dispatch_invention again");
    expect(next.guidance).not.toContain("submit_invention_build");
    // Reverify rebuilds the changed leaf and leaves the never-built split to dispatch.
    const rebuilt = await reverify(context);
    expect(rebuilt.rebuilt).toEqual([{ node_id: "1.1.1", passed: true }]);
    const again = await dispatchInWorkspace(context, request());
    if (!again.ok) throw again.error;
    expect(again.value.dispatched).toEqual([passedRow("1.1")]);
    expect(again.value.phase).toBe("complete");
    expect(again.value).not.toHaveProperty("limitations");
  });
});

describe("dispatchGlue", () => {
  it("hands reverify more than 256 splits without throwing", async () => {
    const { context, ledgers, glueRuns } = await setup({ exit: 0 });
    ledgers.set(WS, wideLedger(300));
    const built = await dispatchGlue(context, { workspace: WS, limit: 2 });
    if (!built.ok) throw built.error;
    expect(built.value).toHaveLength(2);
    for (const row of built.value)
      expect(row).toMatchObject({ attempts: 1, passed: true, glue: true });
    expect(glueRuns).toEqual(["glue-test", "glue-test"]);
  });

  it("returns a failed ledger read as the error", async () => {
    const { context } = await setup({ exit: 0 });
    const unreadable: InventionServiceContext = {
      ...context,
      store: {
        ...context.store,
        read: async () =>
          err(new AnalysisInputError("read", { userMessage: "disk gone" })),
      },
    };
    const built = await dispatchGlue(unreadable, { workspace: WS, limit: 50 });
    expect(built.ok).toBe(false);
    expect(!built.ok && built.error.userMessage).toBe("disk gone");
  });

  it("leaves a split in skip alone", async () => {
    const { context, glueRuns } = await builtPair(LEFT, RIGHT);
    const built = await dispatchGlue(context, {
      workspace: WS,
      limit: 50,
      skip: new Set(["1.1"]),
    });
    expect(built).toEqual(ok([passedRow("1.2")]));
    expect(glueRuns).toEqual(["glue-test right"]);
  });

  it("does no reverify work when no split is ready", async () => {
    const { context, calls } = await setup({ exit: 0 });
    const unbuilt = { ...calls };
    const waiting = await dispatchGlue(context, { workspace: WS, limit: 50 });
    expect(waiting).toEqual(ok([]));
    expect(calls).toEqual({ ...unbuilt, read: unbuilt.read + 1 });
    const all = await dispatchInWorkspace(context, request());
    expect(all.ok && all.value.phase).toBe("complete");
    const built = { ...calls };
    const complete = await dispatchGlue(context, { workspace: WS, limit: 50 });
    expect(complete).toEqual(ok([]));
    expect(calls).toEqual({ ...built, read: built.read + 1 });
  });

  it("does no reverify work while the decomposition is open", async () => {
    const { context, ledgers, glueRuns, calls } = await setup({ exit: 0 });
    // Split 1.2 joins two facts and is ready, but node 1.1.1 has no decision, so a build is refused.
    ledgers.set(WS, wideLedger(3, "1.1.1"));
    const before = { ...calls };
    const built = await dispatchGlue(context, { workspace: WS, limit: 50 });
    expect(built).toEqual(ok([]));
    expect(glueRuns).toEqual([]);
    expect(calls).toEqual({ ...before, read: before.read + 1 });
  });

  it("builds a split with unset integration only when it has a test command", async () => {
    const { context, glueRuns } = await builtPair(
      split("1.1", undefined, ["glue-test", "left"]),
      split("1.2", undefined),
    );
    const built = await dispatchGlue(context, { workspace: WS, limit: 50 });
    expect(built).toEqual(ok([passedRow("1.1")]));
    expect(glueRuns).toEqual(["glue-test left"]);
  });

  it("rebuilds a split with unset integration from its recorded build", async () => {
    const { context, glue, glueRuns } = await builtPair(
      split("1.1", undefined),
      split("1.2", undefined),
    );
    glue.exit = 1;
    const byHand = await submitBuildInWorkspace(context, {
      workspace: WS,
      node_id: "1.1",
      files: [],
      test_files: [],
      edited_files: [],
      require_red: false,
      test_command: ["glue-test", "left"],
      timeout_ms: 1000,
    });
    if (!byHand.ok) throw byHand.error;
    expect(byHand.value.build?.passed).toBe(false);
    glue.exit = 0;
    const built = await dispatchGlue(context, { workspace: WS, limit: 50 });
    expect(built).toEqual(ok([passedRow("1.1")]));
    expect(glueRuns).toEqual(["glue-test left", "glue-test left"]);
  });
});

describe("repairing a failed dispatch glue build", () => {
  it("retries only the selected split once after the repair attempt", async () => {
    const { context, glue, glueRuns } = await builtPair(LEFT, RIGHT);
    glue.exit = 1;
    const snapshotFiles = async () => {
      glue.exit = 0;
      return err(
        new AnalysisInputError("repair_invention", {
          userMessage: "snapshot failed",
        }),
      );
    };
    const result = await dispatchInWorkspace(
      { ...context, probe: { ...context.probe, snapshotFiles } },
      request({ repair: true, node_ids: ["1.1"], limit: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair?.nodes).toMatchObject([
      { node_id: "1.1", repaired: false, reason: "snapshot failed" },
    ]);
    expect(result.value.dispatched).toEqual([passedRow("1.1")]);
    expect(glueRuns).toEqual(Array.from({ length: 3 }, () => "glue-test left"));
  });

  it("starts no repair when the shared budget has run out", async () => {
    const { context, glue, glueRuns } = await builtPair(LEFT, RIGHT);
    glue.exit = 1;
    const result = await dispatchInWorkspace(
      context,
      request({ repair: true, node_ids: ["1.1"] }),
      undefined,
      { budgetUsd: 0 },
    );
    if (!result.ok) throw result.error;
    expect(result.value.repair).toBeUndefined();
    expect(result.value.dispatched).toEqual([failedRow("1.1")]);
    expect(glueRuns).toEqual(["glue-test left"]);
  });
});

describe("glueStep", () => {
  const applying = { workspace: WS, apply: true, limit: 50 };

  it("builds an unrelated ready split after a failed one, which it does not run again", async () => {
    const { context, glueRuns } = await builtPair(LEFT, RIGHT);
    const dispatched = [failedRow("1.1")];
    const again = await glueStep(context, {
      request: applying,
      dispatched,
      tried: new Set<string>(),
    });
    expect(again).toEqual(ok(true));
    expect(dispatched).toEqual([failedRow("1.1"), passedRow("1.2")]);
    expect(glueRuns).toEqual(["glue-test right"]);
    expect(glueCount(dispatched)).toBe(2);
  });

  it("leaves the splits of the caller's skip set alone", async () => {
    const { context, glueRuns } = await builtPair(LEFT, RIGHT);
    const dispatched: LeafOutcome[] = [];
    const again = await glueStep(context, {
      request: applying,
      dispatched,
      tried: new Set<string>(),
      skip: new Set(["1.2"]),
    });
    expect(again).toEqual(ok(true));
    expect(dispatched).toEqual([passedRow("1.1")]);
    expect(glueRuns).toEqual(["glue-test left"]);
  });

  it("builds no more splits than the leaves and the glue rows left of the limit", async () => {
    const { context, glueRuns } = await builtPair(LEFT, RIGHT);
    const tried = new Set(["1.1.1", "1.1.2", "1.2.1", "1.2.2"]);
    const dispatched = [failedRow("1.2")];
    const spent = await glueStep(context, {
      request: { ...applying, limit: 5 },
      dispatched,
      tried,
    });
    expect(spent).toEqual(ok(false));
    expect(glueRuns).toEqual([]);
    const last = await glueStep(context, {
      request: { ...applying, limit: 6 },
      dispatched,
      tried,
    });
    expect(last).toEqual(ok(true));
    expect(dispatched).toEqual([failedRow("1.2"), passedRow("1.1")]);
  });

  it("builds nothing without apply or after a builder that could not start", async () => {
    const { context, glueRuns } = await builtPair(LEFT, RIGHT);
    const preview = await glueStep(context, {
      request: { ...applying, apply: false },
      dispatched: [],
      tried: new Set<string>(),
    });
    const stalled: LeafOutcome[] = [
      { node_id: "1.1.1", attempts: 0, passed: false, not_started: true },
    ];
    const halted = await glueStep(context, {
      request: applying,
      dispatched: stalled,
      tried: new Set<string>(),
    });
    expect([preview, halted]).toEqual([ok(false), ok(false)]);
    expect(glueRuns).toEqual([]);
    expect(stalled).toHaveLength(1);
  });
});

describe("nextAfterGlueFailure", () => {
  const projected: InventionNextAction = {
    action: "build",
    node_id: "1",
    title: "T",
    goal: "g",
    guidance: "generic",
  };
  const ledger = {
    nodes: { "1.1": { node_id: "1.1", title: "Reader", goal: "read" } },
  } as unknown as InventionLedger;

  it("keeps the projected step without a glue row and after a passed one", () => {
    const failedLeaf: LeafOutcome = {
      node_id: "1.1.1",
      attempts: 2,
      passed: false,
      reason: "x",
    };
    expect(nextAfterGlueFailure(ledger, [], projected)).toBe(projected);
    expect(
      nextAfterGlueFailure(ledger, [failedLeaf, passedRow("1.1")], projected),
    ).toBe(projected);
  });

  it("sends the caller to the failed split with its reason and no hand-submitted build", () => {
    const next = nextAfterGlueFailure(
      ledger,
      [passedRow("1.2"), failedRow("1.1"), failedRow("1")],
      projected,
    );
    expect(next).toEqual({
      action: "build",
      node_id: "1.1",
      title: "Reader",
      goal: "read",
      guidance: expect.stringContaining("glue broke"),
    });
    expect(next.guidance).toContain("repair_invention");
    expect(next.guidance).toContain("reverify_invention");
    expect(next.guidance).toContain("dispatch_invention");
    expect(next.guidance).not.toContain("submit_invention_build");
  });

  it("says only that the test failed when the row gives no other reason", () => {
    const bare: LeafOutcome = { ...passedRow("1.3"), passed: false };
    const next = nextAfterGlueFailure(ledger, [bare], projected);
    expect(next).toMatchObject({ node_id: "1.3", title: "", goal: "" });
    expect(next.guidance).toContain("Split 1.3's integration test failed.");
    expect(next.guidance).toContain("repair_invention");
    // A row that carries the fallback sentence as its reason does not say it twice.
    const fallback: LeafOutcome = {
      ...bare,
      reason: "Split 1.3's integration test failed.",
    };
    const again = nextAfterGlueFailure(ledger, [fallback], projected);
    expect(again.guidance).toBe(next.guidance);
  });
});
