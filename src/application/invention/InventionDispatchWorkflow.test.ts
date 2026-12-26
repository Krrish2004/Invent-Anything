import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { testNotRunIssue } from "../../domain/invention/inventionDecisionFault.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { dispatchInWorkspace, rivalsOf } from "./InventionDispatchWorkflow.js";
import { trackAttemptFiles } from "./InventionDispatchClean.js";
import {
  buildable,
  builderCalls,
  builderConfig,
  know,
  passRun,
  request,
  scope,
  setup,
  type Builder,
} from "./InventionDispatchWorkflow.fixture.js";

describe("dispatchInWorkspace", () => {
  it("leaves nested leaves to the nested workflow and previews other ready leaves", async () => {
    const { context } = await setup();
    const { workspace, operation } = scope;
    const loaded = await context.store.read(workspace, operation);
    if (!loaded.ok) throw loaded.error;
    const ledger = loaded.value;
    const leaf = ledger?.nodes["1.1"];
    if (ledger === null || leaf?.decision?.kind !== "buildable")
      throw new Error("Missing buildable leaf.");
    const nested = {
      ...leaf,
      decision: {
        ...leaf.decision,
        existing: { source: { kind: "invention" as const, path: "child" } },
      },
    };
    await context.store.write(
      workspace,
      {
        ...ledger,
        nodes: { ...ledger.nodes, "1.1": nested },
      },
      operation,
    );
    const preview = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    if (!preview.ok) throw preview.error;
    expect(preview.value.dispatched?.map((entry) => entry.node_id)).toEqual([
      "1.2",
    ]);
  });

  it("previews the leaves and writes nothing", async () => {
    const { context, briefs, runTest, claims } = await setup();
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      {
        node_id: "1.1",
        attempts: 0,
        passed: false,
        reason: "builder --brief <brief>",
      },
      {
        node_id: "1.2",
        attempts: 0,
        passed: false,
        reason: "builder --brief <brief>",
      },
    ]);
    expect(briefs.size).toBe(0);
    expect(claims()).toEqual([]);
    expect(builderCalls(runTest)).toHaveLength(0);
  });

  it("builds two leaves in one round at concurrency 2", async () => {
    let inFlight = 0;
    let peak = 0;
    const { context, claims } = await setup({
      config: builderConfig({ concurrency: 2 }),
      builder: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((done) => setTimeout(done, 30));
        inFlight -= 1;
        return passRun;
      },
    });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(peak).toBe(2);
    expect(
      result.value.dispatched
        ?.map((d) => [d.node_id, d.attempts, d.passed])
        .sort(),
    ).toEqual([
      ["1.1", 1, true],
      ["1.2", 1, true],
    ]);
    expect(claims()).toEqual([]);
    expect(result.value.ready_to_build).toEqual(["1"]);
  });

  it("retries with the failure appended to the brief", async () => {
    const { context, briefs } = await setup({
      builder: async (_id, call) =>
        call === 1
          ? { ...passRun, exit_code: 2, output_tail: "boom" }
          : passRun,
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      { node_id: "1.1", attempts: 2, passed: true },
    ]);
    const [first, second] = briefs.get("1.1")!;
    expect(first).not.toContain("Attempt 1 failed");
    expect(second).toContain(
      "## Attempt 1 failed\n\nBuilder exited with 2.\nboom",
    );
  });

  it("reports a builder that always fails and releases the claim", async () => {
    const { context, claims } = await setup({
      builder: async () => ({ ...passRun, exit_code: 1, output_tail: "nope" }),
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    const [only] = result.value.dispatched ?? [];
    expect(only).toMatchObject({ node_id: "1.1", attempts: 2, passed: false });
    expect(only?.reason).toContain("nope");
    expect(claims()).toEqual([]);
  });

  it("counts a timeout as a failed attempt", async () => {
    const { context } = await setup({
      config: builderConfig({ attempts: 1 }),
      builder: async () => ({ ...passRun, exit_code: null, timed_out: true }),
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]?.reason).toContain("timed out");
  });
});

describe("dispatchInWorkspace spend", () => {
  const cost = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 2 };

  it("sums each attempt's cost into the entry and the result", async () => {
    const { context } = await setup({
      cost,
      builder: async (id, call) =>
        id === "1.1" && call === 1 ? { ...passRun, exit_code: 1 } : passRun,
    });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const byNode = new Map(result.value.dispatched?.map((d) => [d.node_id, d]));
    expect(byNode.get("1.1")?.spend).toEqual({
      usd: 1,
      runs: 2,
      input_tokens: 20,
      output_tokens: 4,
    });
    expect(byNode.get("1.2")?.spend).toEqual(cost);
    expect(result.value.spend).toEqual({
      usd: 1.5,
      runs: 3,
      input_tokens: 30,
      output_tokens: 6,
    });
  });

  it("starts no builder once the call's spend reaches its budget", async () => {
    const { context } = await setup({ cost });
    // Concurrency 1: the first leaf's run spends 0.50, so the second never starts.
    const result = await dispatchInWorkspace(context, request(), undefined, {
      budgetUsd: 0.4,
    });
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.map((d) => d.node_id)).toEqual(["1.1"]);
    expect(result.value.spend?.usd).toBeCloseTo(0.5, 5);
  });

  it("omits spend when no run left a cost file", async () => {
    const { context } = await setup();
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.spend).toBeUndefined();
    expect(result.value.dispatched?.every((d) => d.spend === undefined)).toBe(
      true,
    );
  });
});

describe("dispatchInWorkspace test-first and refusals", () => {
  it("gives a leaf with no tests the test-first brief and requires red", async () => {
    const { context, briefs, redCheck } = await setup({ tests: [] });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([
      { node_id: "1.1", attempts: 1, passed: true },
    ]);
    expect(briefs.get("1.1")![0]).toMatch(
      /^## Write the tests first\n\nWrite a\.test\.ts first, from the interface and test plan above\. It must fail before the implementation exists\./u,
    );
    expect(redCheck).toHaveBeenCalledTimes(1);
  });

  it("runs concurrent test-first red checks in a sandbox copy", async () => {
    const { context, redCheck } = await setup({
      tests: [],
      config: builderConfig({ concurrency: 2 }),
    });
    const sandbox = vi.fn(async () =>
      ok({ root: "/sandbox/copy", dispose: async () => undefined }),
    );
    const isolated = {
      ...context,
      probe: { ...context.probe, sandbox },
    } as typeof context;
    await dispatchInWorkspace(isolated, request({ node_ids: ["1.1"] }));
    expect(sandbox).toHaveBeenCalled();
    expect((redCheck.mock.calls as unknown[][])[0]?.[0]).toBe("/sandbox/copy");
  });

  it("does not require red when tests already exist", async () => {
    const { context, briefs, redCheck } = await setup();
    await dispatchInWorkspace(context, request({ node_ids: ["1.1"] }));
    expect(briefs.get("1.1")![0]).not.toContain("Write the tests first");
    expect(redCheck).not.toHaveBeenCalled();
  });

  it("measures planned test files and fixtures apart from the source and keeps fixtures out of the command", async () => {
    const { context, probe } = await setup({ tests: ["src/a.test.ts"] });
    const golden = "tests/golden/sample.txt";
    // Setup decided 1.1 with a.ts: reopen it, then plan a source and its test.
    await changeInWorkspace(context, scope, {
      kind: "decide",
      node_id: "1.1",
      decision: { kind: "reopen" },
    });
    const decided = await changeInWorkspace(
      context,
      scope,
      buildable("1.1", ["src/a.ts", "src/a.test.ts", golden]),
    );
    expect(decided.ok).toBe(true);
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]?.passed).toBe(true);
    const measured = (probe.measure as ReturnType<typeof vi.fn>).mock.calls.map(
      (call) => call[1] as string[],
    );
    expect(measured).toContainEqual(["src/a.ts"]);
    const tests = measured.filter((paths) => paths.includes("src/a.test.ts"));
    expect(tests).toEqual([["src/a.test.ts", golden]]);
    const snapshot = await context.store.read(scope.workspace, scope.operation);
    if (!snapshot.ok) throw snapshot.error;
    expect(snapshot.value?.nodes["1.1"]?.build?.test_command).toEqual([
      "vitest",
      "run",
      "src/a.test.ts",
    ]);
  });

  it("writes the builder brief, not the MCP submit brief", async () => {
    const { context, briefs } = await setup({ tests: [] });
    await dispatchInWorkspace(context, request({ node_ids: ["1.1"] }));
    const text = briefs.get("1.1")![0]!;
    expect(text).toContain("## What to do");
    expect(text).toContain("IA builds and submits this node for you.");
    expect(text).toContain("`a.test.ts`");
    expect(text).toContain("## Write the tests first");
    expect(text).not.toContain("submit_invention_build");
  });

  it("refuses without a builder config", async () => {
    const { context } = await setup({
      config: { test_runner: { command: ["vitest"] } },
    });
    const result = await dispatchInWorkspace(context, request());
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
  });

  it("refuses when the store lacks brief or claim support", async () => {
    const { context } = await setup({ ports: false });
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
  });

  it("respects the limit", async () => {
    const { context, runTest } = await setup();
    const result = await dispatchInWorkspace(context, request({ limit: 1 }));
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toHaveLength(1);
    expect(builderCalls(runTest)).toHaveLength(1);
    const preview = await dispatchInWorkspace(
      context,
      request({ apply: false, limit: 1 }),
    );
    expect(preview.ok && preview.value.dispatched).toHaveLength(1);
  });

  it("does not retry a failed leaf in the same call", async () => {
    const { context, runTest } = await setup({
      config: builderConfig({ attempts: 1 }),
      builder: async () => ({ ...passRun, exit_code: 1 }),
    });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toHaveLength(2);
    expect(builderCalls(runTest)).toHaveLength(2);
  });
});

describe("protecting new files after a failed dispatch", () => {
  it("leaves a planned file replaced after the builder alongside an unrelated write", async () => {
    const { context, workspaceFiles } = await setup();
    let digest = "a".repeat(64);
    const probe = {
      ...context.probe,
      measure: async (_ws: string, paths: readonly string[]) =>
        ok(paths.map((path) => ({ path, loc: 1, sha256: digest }))),
    };
    const tracked = await trackAttemptFiles(
      { ...context, probe },
      { workspace: scope.workspace, builder: { concurrency: 1 } },
      ["a.ts"],
    );
    workspaceFiles.add("a.ts");
    workspaceFiles.add("worker.ts");
    await tracked.afterAttempt();
    expect(await tracked.canRetry()).toBe(true);
    digest = "b".repeat(64);
    expect(await tracked.canRetry()).toBe(false);
    expect(await tracked.clean("1.1", { attempt: 1, text: "failed" })).toEqual({
      removed: [],
      unattributed: ["a.ts", "worker.ts"],
    });
    expect([...workspaceFiles]).toEqual(["a.ts", "worker.ts"]);
  });

  it("attributes boot test files named in the deciding command to the failing leaf", async () => {
    const boots = ["tests/boot_probe.c", "tests/boot_probe.expect"];
    const env = await setup({
      config: builderConfig({ concurrency: 2, attempts: 1 }),
      builder: async (_id, _call, files) => {
        for (const boot of boots) files.add(boot);
        return { ...passRun, exit_code: 1 };
      },
    });
    await changeInWorkspace(env.context, scope, {
      kind: "decide",
      node_id: "1.1",
      decision: { kind: "reopen" },
    });
    const command = buildable("1.1", ["src/probe.c"]);
    const decided = await changeInWorkspace(env.context, scope, {
      ...command,
      decision: {
        ...command.decision,
        test_command: ["make", "boot", "TEST=probe"],
      },
    });
    if (!decided.ok) throw decided.error;
    const result = await dispatchInWorkspace(
      env.context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]?.removed).toEqual(boots);
  });
});

const failing =
  (files: string[]): Builder =>
  async (_id, _call, fs) => {
    for (const file of files) fs.add(file);
    return { ...passRun, exit_code: 2, output_tail: "boom" };
  };

describe("cleaning up failed attempts", () => {
  it("removes only the failed leaf's new plan and logs unclaimed writes", async () => {
    const { context, workspaceFiles, logs } = await setup({
      files: ["README.md", "old.py"],
      keepLogs: true,
      builder: failing(["wc.py", "test_wc.py", "b.ts", "a.ts"]),
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    // a.ts is node 1.1's own plan; node 1.2's plan owns b.ts. The failing leaf's own plan is replaced.
    expect(result.value.dispatched).toEqual([
      expect.objectContaining({
        node_id: "1.1",
        passed: false,
        removed: ["a.ts"],
        unattributed: ["test_wc.py", "wc.py"],
      }),
    ]);
    expect(result.value.removed).toEqual(["a.ts"]);
    expect([...workspaceFiles].sort()).toEqual([
      "README.md",
      "b.ts",
      "old.py",
      "test_wc.py",
      "wc.py",
    ]);
    expect(logs.get("/logs/1.1/attempt-2.log")).toContain("- wc.py");
  });

  it("never removes a file that existed before the first attempt", async () => {
    const { context, workspaceFiles } = await setup({
      files: ["./a.ts"],
      builder: failing(["a.ts", "extra.py"]),
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.removed).toBeUndefined();
    expect(result.value.dispatched?.[0]?.unattributed).toEqual(["extra.py"]);
    expect(workspaceFiles.has("a.ts")).toBe(true);
  });

  it("keeps every file when a later attempt passes", async () => {
    const { context, workspaceFiles } = await setup({
      builder: async (_id, call, fs) => {
        fs.add(`try-${call}.py`);
        return call === 1 ? { ...passRun, exit_code: 2 } : passRun;
      },
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]).toMatchObject({ passed: true });
    expect(result.value.removed).toBeUndefined();
    expect([...workspaceFiles].sort()).toEqual(["try-1.py", "try-2.py"]);
  });

  it("reports unclaimed files across failed attempts", async () => {
    const { context, workspaceFiles } = await setup({
      builder: async (_id, call, fs) => {
        fs.add(`try-${call}.py`);
        return { ...passRun, exit_code: 2 };
      },
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]?.unattributed).toEqual([
      "try-1.py",
      "try-2.py",
    ]);
    expect(workspaceFiles.size).toBe(2);
  });
});

describe("dispatch cleanup across concurrency settings", () => {
  it("preserves even a same-directory write at concurrency 2", async () => {
    const { context, workspaceFiles, logs } = await setup({
      config: builderConfig({ concurrency: 2, attempts: 1 }),
      keepLogs: true,
      files: ["README.md"],
      builder: async (id, _call, fs) => {
        if (id === "1.1") {
          fs.add("a.ts");
          fs.add("a-new.ts");
          fs.add("docs/stray.md");
          return { ...passRun, exit_code: 2 };
        }
        fs.add("pkg/b-extra.ts");
        return passRun;
      },
    });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const entry = (id: string) =>
      result.value.dispatched?.find((e) => e.node_id === id);
    expect(entry("1.1")).toMatchObject({
      passed: false,
      removed: ["a.ts"],
    });
    expect(entry("1.1")?.unattributed).toContain("docs/stray.md");
    expect(entry("1.1")?.unattributed).toContain("a-new.ts");
    expect(entry("1.2")).toMatchObject({ passed: true });
    expect(entry("1.2")?.unattributed).toBeUndefined();
    expect([...workspaceFiles].sort()).toEqual([
      "README.md",
      "a-new.ts",
      "docs/stray.md",
      "pkg/b-extra.ts",
    ]);
    expect(logs.get("/logs/1.1/attempt-1.log")).toContain("unattributed");
  });

  it("keeps a passing leaf's files and removes nothing for it", async () => {
    const { context, workspaceFiles } = await setup({
      config: builderConfig({ concurrency: 2, attempts: 1 }),
      builder: async (_id, _call, fs) => {
        fs.add("shared-new.ts");
        return passRun;
      },
    });
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    expect(result.value.removed).toBeUndefined();
    expect(workspaceFiles.has("shared-new.ts")).toBe(true);
  });

  it("preserves and reports unrelated writes at concurrency 1", async () => {
    const { context, workspaceFiles } = await setup({
      config: builderConfig({ concurrency: 1, attempts: 1 }),
      builder: failing(["docs/stray.md", "wc.py"]),
    });
    const result = await dispatchInWorkspace(
      context,
      request({ node_ids: ["1.1"] }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.dispatched?.[0]).toMatchObject({
      unattributed: ["docs/stray.md", "wc.py"],
    });
    expect(result.value.dispatched?.[0]?.removed).toBeUndefined();
    expect(workspaceFiles.size).toBe(2);
  });
});

describe("decision faults", () => {
  const failingBuilder: Builder = async () => ({ ...passRun, exit_code: 1 });
  const dispatchOne = async (
    setupResult: Awaited<ReturnType<typeof setup>>,
  ) => {
    const result = await dispatchInWorkspace(
      setupResult.context,
      request({ node_ids: ["1.2"] }),
    );
    if (!result.ok) throw result.error;
    return result.value.dispatched?.[0];
  };

  it("stops after one attempt when the leaf's test command cannot run", async () => {
    const env = await setup({ builder: failingBuilder });
    env.runTest.mockImplementation((async (
      _ws: string,
      command: readonly string[],
    ) =>
      command[0] === "builder"
        ? ok({ ...passRun, exit_code: 0 })
        : err(
            new AnalysisInputError(
              "submit_invention_build",
              {
                userMessage:
                  'The test command "t" did not run: spawn t EACCES.',
              },
              [testNotRunIssue],
            ),
          )) as never);
    const entry = await dispatchOne(env);
    expect(entry).toMatchObject({
      node_id: "1.2",
      attempts: 1,
      passed: false,
      decision_fault: true,
    });
    expect(entry?.reason).toContain("did not run");
    expect(builderCalls(env.runTest)).toHaveLength(1);
    expect(env.claims()).toEqual([]);
  });

  it("stops after one attempt on an undeclared dependency", async () => {
    const env = await setup({ builder: async () => passRun });
    (env.probe as unknown as { imports: unknown }).imports = async () =>
      ok(new Map([["b.ts", ["a.ts"]]]));
    const entry = await dispatchOne(env);
    expect(entry).toMatchObject({
      attempts: 1,
      passed: false,
      decision_fault: true,
    });
    expect(entry?.reason).toContain("not upstream");
    expect(builderCalls(env.runTest)).toHaveLength(1);
  });

  it("points next at deciding the faulted leaf again, and a plain failure keeps the projected next", async () => {
    const env = await setup({ builder: async () => passRun });
    (env.probe as unknown as { imports: unknown }).imports = async () =>
      ok(new Map([["b.ts", ["a.ts"]]]));
    const faulted = await dispatchInWorkspace(
      env.context,
      request({ node_ids: ["1.2"] }),
    );
    if (!faulted.ok) throw faulted.error;
    expect(faulted.value.next).toMatchObject({
      action: "decide",
      node_id: "1.2",
    });
    expect(faulted.value.next.guidance).toContain('decide kind "reopen"');
    expect(faulted.value.next.guidance).toContain("not upstream");

    const plain = await setup({ builder: failingBuilder });
    const failed = await dispatchInWorkspace(
      plain.context,
      request({ node_ids: ["1.2"] }),
    );
    if (!failed.ok) throw failed.error;
    expect(failed.value.dispatched?.[0]?.decision_fault).toBeUndefined();
    expect(failed.value.next.action).not.toBe("decide");
  });

  const withCommand = (command: ReturnType<typeof buildable>) => ({
    ...command,
    decision: {
      ...command.decision,
      test_command: ["node", "--test", "b.test.ts"],
    },
  });

  it("stops after one attempt on a leaf that plans only tests", async () => {
    const env = await setup({
      builder: async () => passRun,
      tests: ["b.test.ts"],
    });
    for (const command of [
      {
        kind: "decide" as const,
        node_id: "1.2",
        decision: { kind: "reopen" as const },
      },
      withCommand(buildable("1.2", ["b.test.ts"])),
    ])
      await changeInWorkspace(env.context, scope, command);
    const entry = await dispatchOne(env);
    expect(entry).toMatchObject({
      node_id: "1.2",
      attempts: 1,
      passed: false,
      decision_fault: true,
    });
    expect(entry?.reason).toContain("source file");
    expect(builderCalls(env.runTest)).toHaveLength(1);
  });

  it("still retries an ordinary failing build and marks no decision fault", async () => {
    const env = await setup({ builder: failingBuilder });
    const entry = await dispatchOne(env);
    expect(entry).toMatchObject({ attempts: 2, passed: false });
    expect(entry?.decision_fault).toBeUndefined();
    expect(builderCalls(env.runTest)).toHaveLength(2);
  });
});

type Command = Parameters<typeof changeInWorkspace>[2];

/** Apply the commands in order; a refused one fails the test. */
const change = async (
  context: InventionServiceContext,
  commands: readonly Command[],
): Promise<void> => {
  for (const command of commands) {
    const changed = await changeInWorkspace(context, scope, command);
    if (!changed.ok) throw changed.error;
  }
};
const reopen = (node_id: string): Command => ({
  kind: "decide",
  node_id,
  decision: { kind: "reopen" },
});

describe("dispatchInWorkspace preview limitations", () => {
  it("reports reference findings without adding a dispatch failure", async () => {
    const { context } = await setup();
    const recorded = await context.store.read(scope.workspace, scope.operation);
    if (!recorded.ok) throw recorded.error;
    const ledger = recorded.value;
    const root = ledger?.nodes["1"];
    if (ledger === null || root?.knowledge == null)
      throw new Error("Missing root knowledge.");
    const citing = {
      ...root,
      knowledge: {
        ...root.knowledge,
        sources: [{ basis: "observed" as const, reference: "refs/missing.h" }],
      },
    };
    const result = await dispatchInWorkspace(
      {
        ...context,
        store: {
          ...context.store,
          read: async () =>
            ok({ ...ledger, nodes: { ...ledger.nodes, "1": citing } }),
        },
        probe: { ...context.probe, listFiles: async () => ok([]) },
      },
      request({ apply: false }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.reference_limitations).toEqual([
      "Node 1 cites refs/missing.h, which is not in the workspace.",
    ]);
    expect(result.value.limitations).toBeUndefined();
  });

  it("previews with the tree's end-to-end gap as a limitation", async () => {
    const { context, briefs } = await setup();
    // Right now runs on top of Left, and nothing tests the two together.
    const right = buildable("1.2", ["b.ts"]);
    await change(context, [
      reopen("1.2"),
      { ...right, decision: { ...right.decision, depends_on: ["1.1"] } },
    ]);
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    if (!result.ok) throw result.error;
    expect(result.value.limitations).toEqual([
      expect.stringContaining("runs Right on top of Left"),
    ]);
    // Right waits for Left, so only Left would be dispatched.
    expect(result.value.dispatched?.map((d) => d.node_id)).toEqual(["1.1"]);
    expect(briefs.size).toBe(0);
  });

  it("previews without limitations when the tree has no gap", async () => {
    const { context } = await setup();
    const result = await dispatchInWorkspace(
      context,
      request({ apply: false }),
    );
    if (!result.ok) throw result.error;
    expect(result.value).not.toHaveProperty("limitations");
  });
});

describe("rivalsOf", () => {
  const planning = (files: string[], test_command?: string[]) => ({
    decision: {
      kind: "buildable",
      files,
      ...(test_command !== undefined && { test_command }),
    },
  });
  const ledger = {
    nodes: {
      "1.1": planning(["src/fmt.c", "tests/test_fmt.c"]),
      "1.2.1": planning(["./arch/serial.c", "arch/serial.h"]),
      "1.2.2": planning(["src/kmain.c"], ["make", "boot", "TEST=uart"]),
    },
  } as unknown as InventionLedger;
  const batch = ["1.1", "1.2.1", "1.2.2"];

  it("counts the boot test files a sibling's plan implies as that sibling's files", () => {
    const rivals = rivalsOf(ledger, batch, "1.1");
    expect(rivals).toEqual(
      expect.arrayContaining([
        "arch/serial.c",
        "arch/serial.h",
        "tests/boot_serial.c",
        "tests/boot_serial.expect",
        "src/kmain.c",
        "tests/boot_kernel.expect",
        "tests/boot_uart.c",
        "tests/boot_uart.expect",
      ]),
    );
    expect(rivals).not.toContain("src/fmt.c");
  });

  it("leaves out the leaf's own files, planned or implied", () => {
    const rivals = rivalsOf(ledger, batch, "1.2.1");
    expect(rivals).toContain("tests/test_fmt.c");
    expect(rivals).toContain("tests/boot_uart.expect");
    expect(rivals).not.toContain("arch/serial.c");
    expect(rivals).not.toContain("tests/boot_serial.expect");
    expect(rivalsOf(ledger, ["1.2.1"], "1.2.1")).toEqual([]);
  });
});

describe("dispatchInWorkspace next after a failed glue build", () => {
  /**
   * Node 1.1 becomes a split over a.ts and c.ts whose integration test `glue-test` fails; leaf 1.2
   * keeps b.ts. The builder and the leaves' own tests pass.
   */
  const failingGlue = async () => {
    const env = await setup({ tests: ["a.test.ts", "b.test.ts", "c.test.ts"] });
    await change(env.context, [
      reopen("1.1"),
      {
        kind: "decide",
        node_id: "1.1",
        decision: {
          kind: "split",
          glue: "join",
          integration: "tests",
          test_command: ["glue-test"],
          children: [
            { title: "Reader", goal: "r" },
            { title: "Writer", goal: "w" },
          ],
        },
      },
      know("1.1.1"),
      know("1.1.2"),
      buildable("1.1.1", ["a.ts"]),
      buildable("1.1.2", ["c.ts"]),
    ]);
    const run = async (_ws: string, command: readonly string[]) =>
      ok(command[0] === "glue-test" ? { ...passRun, exit_code: 1 } : passRun);
    env.runTest.mockImplementation(run as never);
    return env;
  };

  it("is the build action for the split, without a hand-submitted build", async () => {
    const { context } = await failingGlue();
    const result = await dispatchInWorkspace(context, request());
    if (!result.ok) throw result.error;
    const rows = result.value.dispatched ?? [];
    expect(rows.map((d) => [d.node_id, d.passed])).toEqual([
      ["1.1.1", true],
      ["1.1.2", true],
      ["1.2", true],
      ["1.1", false],
    ]);
    const { next } = result.value;
    expect(next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(next.guidance).toContain("Split 1.1's integration test failed.");
    expect(next.guidance).toContain("call dispatch_invention again");
    expect(next.guidance).not.toContain("submit_invention_build");
  });

  it("still sends the caller to a faulted leaf's decision first", async () => {
    const env = await failingGlue();
    // b.ts of leaf 1.2 imports a.ts of leaf 1.1.1, which 1.2 does not depend on.
    const scans = new Map([["b.ts", ["a.ts"]]]);
    (env.probe as unknown as { imports: unknown }).imports = async (
      _ws: string,
      files: readonly string[],
    ) => ok(files.includes("b.ts") ? scans : new Map<string, string[]>());
    const result = await dispatchInWorkspace(env.context, request());
    if (!result.ok) throw result.error;
    const rows = result.value.dispatched ?? [];
    expect(rows.find((d) => d.node_id === "1.2")).toMatchObject({
      passed: false,
      decision_fault: true,
    });
    expect(rows.find((d) => d.glue === true)).toMatchObject({
      node_id: "1.1",
      passed: false,
    });
    const { next } = result.value;
    expect(next).toMatchObject({ action: "decide", node_id: "1.2" });
    expect(next.guidance).toContain('decide kind "reopen"');
  });
});
