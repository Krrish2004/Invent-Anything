import { describe, expect, it, vi } from "vitest";
import type { InventionCostHistory } from "../../domain/invention/inventionCostHistory.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type {
  InventionResult,
  InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { stalledNote } from "../../domain/invention/inventionRunFault.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { planInWorkspace } from "./InventionPlanWorkflow.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";

const WS = "/work/space";
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "derived", reference: "r" }],
};
const split = {
  kind: "split",
  glue: "join",
  children: [
    { title: "Left", goal: "l" },
    { title: "Right", goal: "r" },
  ],
};
const unit = (files: string[], loc = 20) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: loc,
  depends_on: [],
  files,
});
const answer = (decision: unknown) => JSON.stringify({ knowledge, decision });
const plannerConfig = (over: Record<string, unknown> = {}) => ({
  planner: {
    command: ["planner", "--brief"],
    timeout_ms: 1000,
    attempts: 2,
    ...over,
  },
});
const request = (over: Record<string, unknown> = {}) =>
  ({ workspace: WS, apply: true, max_nodes: 50, ...over }) as never;
const run = (text: string, exit_code = 0): InventionTestRun => ({
  exit_code,
  duration_ms: 1,
  timed_out: false,
  output_tail: text,
});

type Planner = (title: string, call: number, brief: string) => string;
interface Options {
  config?: InventionWorkspaceConfig;
  planner?: Planner;
  files?: Map<string, string>;
  /** The spend each planner run leaves behind in its cost file. */
  cost?: {
    usd: number;
    runs: number;
    input_tokens: number;
    output_tokens: number;
  };
  /** What `.ia/costs.json` holds, when the store keeps a cost history. */
  history?: InventionCostHistory;
}

const titleOf = (brief: string): string =>
  /^# Plan node [\d.]+: (.+)$/mu.exec(brief)![1]!;

const setup = async (options: Options = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const briefs = new Map<string, string[]>();
  const calls = new Map<string, number>();
  const owed = new Set<string>();
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(options.config ?? plannerConfig()),
    ...(options.history !== undefined && {
      readCostHistory: async () => ok({ history: options.history }),
    }),
    writeBrief: async (_ws: string, id: string, text: string) => {
      briefs.set(id, [...(briefs.get(id) ?? []), text]);
      return ok(`/briefs/${id}.md`);
    },
    takeRunCost: async (_ws: string, id: string) =>
      ok(owed.delete(id) ? (options.cost ?? null) : null),
    takePlanAnswer: async (_ws: string, id: string) => {
      const text = options.files?.get(id) ?? null;
      options.files?.delete(id);
      return ok(text);
    },
  } as unknown as InventionLedgerStore;
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) => {
    const id = /plan-([\d.]+)\.md$/u.exec(command.at(-1)!)![1]!;
    const text = briefs.get(`plan-${id}`)!.at(-1)!;
    const call = (calls.get(id) ?? 0) + 1;
    calls.set(id, call);
    owed.add(`plan-${id}`);
    return ok(run(options.planner!(titleOf(text), call, text)));
  });
  const probe = { runTest } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  return { context, briefs, runTest, ledger: () => ledgers.get(WS)! };
};

const tree: Planner = (title) => {
  if (title === "T") return answer(split);
  return answer(unit([title === "Left" ? "a.ts" : "b.ts"]));
};

const planned = (result: Awaited<ReturnType<typeof planInWorkspace>>) =>
  (result as { value: InventionResult }).value.planned!;

describe("planInWorkspace panel integration", () => {
  const withPanel = async (panel?: { size: number; depth: number }) => {
    const made = await setup({
      config: plannerConfig(panel === undefined ? {} : { panel }),
      planner: tree,
    });
    const agentBriefs = new Map<string, string>();
    const store: InventionLedgerStore = {
      ...made.context.store,
      writeAgentBrief: async (_workspace, name, text) => {
        const path = `/briefs/${name}.md`;
        agentBriefs.set(path, text);
        return ok(path);
      },
    };
    const single = made.runTest.getMockImplementation()!;
    made.runTest.mockImplementation(async (workspace, command) => {
      const text = agentBriefs.get(command.at(-1)!);
      return text === undefined
        ? single(workspace, command)
        : ok(run(tree(titleOf(text), 1, text)));
    });
    return { ...made, context: { ...made.context, store }, agentBriefs };
  };

  const rootPanel = { size: 2, depth: 0 };

  it("uses a configured panel for the root and the original planner below its depth", async () => {
    const { context, agentBriefs, briefs, ledger } = await withPanel(rootPanel);
    const result = await planInWorkspace(context, request({ nested: true }));
    expect([...agentBriefs.keys()]).toEqual([
      "/briefs/panel-1-1.md",
      "/briefs/panel-1-2.md",
      "/briefs/judge-1.md",
    ]);
    expect(agentBriefs.get("/briefs/panel-1-1.md")).toContain(
      "## Nested inventions",
    );
    expect([...briefs.keys()]).toEqual(["plan-1.1", "plan-1.2"]);
    expect(planned(result)[0]).toMatchObject({
      node_id: "1",
      decided: "split",
      panel: { candidates: 2, valid: 2, chosen: "judge" },
    });
    expect(ledger().nodes["1"]?.decision?.kind).toBe("split");
  });

  it("takes the request's panel in an unconfigured workspace", async () => {
    const { context, agentBriefs } = await withPanel();
    const result = await planInWorkspace(
      context,
      request({ panel: rootPanel, max_nodes: 1 }),
    );
    expect(agentBriefs.size).toBe(3);
    expect(planned(result)[0]?.panel?.chosen).toBe("judge");
  });

  it("lets a request with size one switch off the configured panel", async () => {
    const { context, agentBriefs, briefs } = await withPanel(rootPanel);
    const result = await planInWorkspace(
      context,
      request({ panel: { ...rootPanel, size: 1 }, max_nodes: 1 }),
    );
    expect(agentBriefs.size).toBe(0);
    expect(briefs.has("plan-1")).toBe(true);
    expect(planned(result)[0]).not.toHaveProperty("panel");
  });
});

describe("planInWorkspace resource gate", () => {
  it("uses the lowered width when sibling nodes are ready", async () => {
    const made = await setup({
      config: plannerConfig({ concurrency: 2 }),
      planner: tree,
    });
    const resourceGate = vi.fn(async (requested: number) =>
      ok({
        concurrency: 1,
        ...(requested > 1 && { limitation: "Memory permits one planner" }),
      }),
    );
    const context = {
      ...made.context,
      probe: { ...made.context.probe, resourceGate },
    };
    const result = await planInWorkspace(context, request());
    expect(resourceGate.mock.calls).toEqual([
      [1, "planners"],
      [2, "planners"],
      [1, "planners"],
    ]);
    expect(planned(result).map((row) => row.node_id)).toEqual([
      "1",
      "1.1",
      "1.2",
    ]);
    expect(result).toMatchObject({
      ok: true,
      value: { limitations: [expect.stringContaining("permits one planner")] },
    });
  });

  it("leaves a preview alone and reports a floor that prevents new starts", async () => {
    const made = await setup({ planner: tree });
    const failure = new AnalysisInputError("plan_invention", {
      userMessage: "Memory below the floor",
    });
    const resourceGate = vi.fn(async () => err(failure));
    const context = {
      ...made.context,
      probe: { ...made.context.probe, resourceGate },
    };
    const preview = await planInWorkspace(context, request({ apply: false }));
    expect(planned(preview)).toHaveLength(1);
    expect(resourceGate).not.toHaveBeenCalled();
    const result = await planInWorkspace(context, request());
    expect(resourceGate).toHaveBeenCalledWith(1, "planners");
    expect(made.runTest).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      value: {
        planned: [],
        limitations: [expect.stringContaining("Memory below the floor")],
      },
    });
  });
});

describe("planInWorkspace run faults", () => {
  it("retains spend and stops after a provider limit without retrying", async () => {
    const cost = { usd: 0.25, runs: 1, input_tokens: 5, output_tokens: 1 };
    const { context, briefs, runTest } = await setup({ planner: tree, cost });
    const runPlanner = runTest.getMockImplementation()!;
    runTest.mockImplementation(async (workspace, command) => {
      await runPlanner(workspace, command);
      return ok(run("provider limit", 1));
    });
    const stalled = {
      class: "provider_limit" as const,
      retry_at: "2100-01-01T00:00:00.000Z",
    };
    const takeRunFault = vi
      .fn<NonNullable<InventionLedgerStore["takeRunFault"]>>()
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce(ok(stalled));
    const result = await planInWorkspace(
      { ...context, store: { ...context.store, takeRunFault } },
      request(),
    );
    const note = stalledNote("1", stalled);
    expect(runTest).toHaveBeenCalledTimes(1);
    expect(briefs.get("plan-1")).toHaveLength(1);
    expect(result).toMatchObject({
      ok: true,
      value: {
        next: { guidance: note },
        limitations: [note],
        planned: [{ attempts: 0, decided: null, stalled, spend: cost }],
      },
    });
  });
});

describe("planInWorkspace", () => {
  it("lists reference digests in the brief and reports newly recorded missing citations", async () => {
    const answerWithCitation = JSON.stringify({
      knowledge: {
        ...knowledge,
        sources: [{ basis: "observed", reference: "refs/missing.h" }],
      },
      decision: unit(["a.ts"]),
    });
    const { context, briefs } = await setup({
      planner: () => answerWithCitation,
    });
    const sha256 = "a".repeat(64);
    const result = await planInWorkspace(
      {
        ...context,
        probe: {
          ...context.probe,
          listFiles: async () => ok(["refs/present.h"]),
          measure: async () => ok([{ path: "refs/present.h", sha256, loc: 3 }]),
        },
      },
      request({ max_nodes: 1 }),
    );
    if (!result.ok) throw result.error;
    expect(briefs.get("plan-1")?.[0]).toContain(
      `refs/present.h (sha256 ${sha256}, 3 lines)`,
    );
    expect(result.value.reference_limitations).toEqual([
      "Node 1 cites refs/missing.h, which is not in the workspace.",
    ]);
    expect(result.value.planned?.[0]?.decided).toBe("buildable");
  });

  it("plans a root into a split and both children into buildable leaves", async () => {
    const { context, ledger, runTest } = await setup({ planner: tree });
    const result = await planInWorkspace(context, request());
    expect(planned(result)).toEqual([
      { node_id: "1", attempts: 1, decided: "split" },
      { node_id: "1.1", attempts: 1, decided: "buildable" },
      { node_id: "1.2", attempts: 1, decided: "buildable" },
    ]);
    expect(runTest).toHaveBeenCalledTimes(3);
    const statuses = inventionStatuses(ledger());
    expect(statuses.get("1.1")).toBe("ready_to_build");
    expect(statuses.get("1.2")).toBe("ready_to_build");
    expect(ledger().nodes["1.1"]?.knowledge).not.toBeNull();
  });

  it("sums every planner run's cost into the node's spend, omitting it when none", async () => {
    const cost = { usd: 0.25, runs: 1, input_tokens: 5, output_tokens: 1 };
    const refusedOnce: Planner = (title, call) =>
      title === "T" || call > 1
        ? tree(title, call, "")
        : answer({ ...unit(["a.ts"]), estimated_loc: 500 });
    const spent = await setup({ planner: refusedOnce, cost });
    const entries = planned(await planInWorkspace(spent.context, request()));
    const left = entries.find((entry) => entry.node_id === "1.1");
    expect(left?.attempts).toBe(2);
    expect(left?.spend).toEqual({
      usd: 0.5,
      runs: 2,
      input_tokens: 10,
      output_tokens: 2,
    });
    expect(entries.find((entry) => entry.node_id === "1")?.spend).toEqual(cost);
    const free = await setup({ planner: tree });
    expect(
      planned(await planInWorkspace(free.context, request())).every(
        (entry) => entry.spend === undefined,
      ),
    ).toBe(true);
  });

  it("starts no planner run whose estimated cost would cross the budget, and totals the spend", async () => {
    const cost = { usd: 0.6, runs: 1, input_tokens: 5, output_tokens: 1 };
    const spent = await setup({ planner: tree, cost });
    const result = await planInWorkspace(spent.context, request(), undefined, {
      budgetUsd: 1,
    });
    // The root runs (no estimate yet); its 0.60 makes the estimate, and 0.60 more would cross 1.00.
    expect(planned(result).map((entry) => entry.node_id)).toEqual(["1"]);
    expect(result.ok && result.value.spend?.usd).toBeCloseTo(0.6, 5);
    // A given estimate holds back even the first run.
    const held = await planInWorkspace(
      (await setup({ planner: tree, cost })).context,
      request(),
      undefined,
      { budgetUsd: 0.5, estimateUsd: 0.6 },
    );
    expect(planned(held)).toEqual([]);
    const none = await planInWorkspace(
      (await setup({ planner: tree, cost })).context,
      request(),
      undefined,
      { budgetUsd: 0 },
    );
    expect(planned(none)).toEqual([]);
  });

  it("retries a refused decision with the reason in the brief", async () => {
    const planner: Planner = (title, call) =>
      title === "T"
        ? answer(split)
        : answer(unit(["a.ts"], title === "Left" && call === 1 ? 119 : 20));
    const bad: Planner = (title, call, brief) =>
      title === "Left" && call === 1
        ? answer({ ...unit(["a.ts"]), estimated_loc: 500 })
        : planner(title, call, brief);
    const { context, briefs } = await setup({ planner: bad });
    const result = await planInWorkspace(context, request());
    expect(planned(result)[1]).toEqual({
      node_id: "1.1",
      attempts: 2,
      decided: "buildable",
    });
    expect(briefs.get("plan-1.1")![1]).toContain("## Attempt 1 refused");
    expect(briefs.get("plan-1.1")![1]).toContain("estimated_loc");
  });

  it("retries a split the ledger refuses and a decision with bad files", async () => {
    const planner: Planner = (title, call) => {
      if (title !== "T") return answer(unit(["a.ts"]));
      return call === 1
        ? answer({ ...split, children: [{ title: "Only", goal: "g" }] })
        : answer(split);
    };
    const { context, briefs } = await setup({ planner });
    const result = await planInWorkspace(context, request({ max_nodes: 1 }));
    expect(planned(result)).toEqual([
      { node_id: "1", attempts: 2, decided: "split" },
    ]);
    expect(briefs.get("plan-1")![1]).toContain("decision.children");
  });

  it("retries invalid JSON", async () => {
    const planner: Planner = (title, call, brief) =>
      call === 1 ? "I could not decide." : tree(title, call, brief);
    const { context, briefs } = await setup({ planner });
    const result = await planInWorkspace(context, request({ max_nodes: 1 }));
    expect(planned(result)[0]?.attempts).toBe(2);
    expect(briefs.get("plan-1")![1]).toContain("not valid JSON");
  });
});

describe("planInWorkspace edge cases", () => {
  it("keeps recorded knowledge when only the decision is refused", async () => {
    let first = true;
    const planner: Planner = (title) => {
      if (title !== "T") return answer(unit(["a.ts"]));
      if (first) {
        first = false;
        return answer({ ...unit(["a.ts"]), depends_on: ["1.1"] });
      }
      return JSON.stringify({ decision: split });
    };
    const { context } = await setup({ planner });
    const result = await planInWorkspace(context, request({ max_nodes: 1 }));
    expect(planned(result)[0]).toEqual({
      node_id: "1",
      attempts: 2,
      decided: "split",
    });
  });

  it("gives up after attempts with the last reason", async () => {
    const planner: Planner = () => "never json";
    const { context, ledger } = await setup({ planner });
    const result = await planInWorkspace(context, request());
    expect(planned(result)).toEqual([
      {
        node_id: "1",
        attempts: 2,
        decided: null,
        reason: "The answer is not valid JSON.",
      },
    ]);
    expect(ledger().nodes["1"]?.decision).toBeNull();
  });

  it("stops at max_nodes", async () => {
    const { context, ledger } = await setup({ planner: tree });
    const result = await planInWorkspace(context, request({ max_nodes: 2 }));
    expect(planned(result)).toHaveLength(2);
    expect(ledger().nodes["1.2"]?.decision).toBeNull();
  });

  it("limits planning to node_ids", async () => {
    const { context } = await setup({ planner: tree });
    await planInWorkspace(context, request({ max_nodes: 1 }));
    const result = await planInWorkspace(
      context,
      request({ node_ids: ["1.2"] }),
    );
    expect(planned(result).map((p) => p.node_id)).toEqual(["1.2"]);
  });

  it("reads a long answer from the answer file", async () => {
    const files = new Map<string, string>([["1", "stale"]]);
    const { context } = await setup({
      planner: () => {
        files.set("1", answer(split));
        return "truncated tail {";
      },
      files,
    });
    const result = await planInWorkspace(context, request({ max_nodes: 1 }));
    expect(planned(result)).toEqual([
      { node_id: "1", attempts: 1, decided: "split" },
    ]);
  });

  it("reports progress", async () => {
    const { context } = await setup({ planner: tree });
    const events: string[] = [];
    await planInWorkspace(
      {
        ...context,
        progress: (event) => events.push(`${event.event}:${event.node_id}`),
      },
      request(),
    );
    expect(events).toEqual(["planned:1", "planned:1.1", "planned:1.2"]);
  });

  it("previews without writing", async () => {
    const { context, briefs, runTest, ledger } = await setup({ planner: tree });
    const before = ledger();
    const result = await planInWorkspace(context, request({ apply: false }));
    expect(planned(result)).toEqual([
      {
        node_id: "1",
        attempts: 0,
        decided: null,
        reason: "planner --brief <brief>",
      },
    ]);
    expect(briefs.size).toBe(0);
    expect(runTest).not.toHaveBeenCalled();
    expect(ledger()).toBe(before);
  });

  it("refuses without a planner config or a command", async () => {
    const none = await setup({ config: {} });
    const missing = await planInWorkspace(none.context, request());
    expect(!missing.ok && JSON.stringify(missing.error)).toContain(
      "Declare planner",
    );
    const preset = await setup({
      config: { planner: { preset: "claude", timeout_ms: 1000, attempts: 2 } },
    });
    const unexpanded = await planInWorkspace(preset.context, request());
    expect(unexpanded.ok).toBe(false);
  });

  it("expands a preset through the probe", async () => {
    const { context, runTest } = await setup({
      config: {
        planner: {
          preset: "claude",
          model: "opus",
          timeout_ms: 1000,
          attempts: 1,
        },
      },
      planner: tree,
    });
    const probe = Object.assign({}, context.probe, {
      plannerPreset: (preset: string, model: string) => [
        `claude-${preset}`,
        model,
      ],
    });
    await planInWorkspace(
      { ...context, probe } as InventionServiceContext,
      request({ max_nodes: 1 }),
    );
    expect(runTest.mock.calls[0]?.[1].slice(0, 2)).toEqual([
      "claude-claude",
      "opus",
    ]);
  });
});

describe("planInWorkspace refusals and config", () => {
  it("marks refusals as conforming to the input contract", async () => {
    const none = await setup({ config: {} });
    const missing = await planInWorkspace(none.context, request());
    expect(!missing.ok && missing.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !missing.ok &&
        (missing.error as AnalysisInputError).conformsToInputContract,
    ).toBe(true);
  });

  it("tells a config with no command or preset from an unexpandable preset", async () => {
    const bare = await setup({
      config: { planner: { timeout_ms: 1000, attempts: 2 } } as never,
    });
    const bareResult = await planInWorkspace(bare.context, request());
    const preset = await setup({
      config: { planner: { preset: "claude", timeout_ms: 1000, attempts: 2 } },
    });
    const presetResult = await planInWorkspace(preset.context, request());
    const message = (r: typeof bareResult) =>
      !r.ok && (r.error as AnalysisInputError).userMessage;
    expect(message(bareResult)).toContain("declare command or preset");
    expect(message(presetResult)).toBe(
      'This probe cannot expand the planner preset "claude".',
    );
  });

  it("returns the error of a config read that fails", async () => {
    const { context } = await setup({ planner: tree });
    const failure = new AnalysisInputError("plan_invention", {
      userMessage: "config unreadable",
    });
    const store = {
      ...context.store,
      readConfig: async () => err(failure),
    } as unknown as InventionLedgerStore;
    const result = await planInWorkspace({ ...context, store }, request());
    expect(result).toEqual(err(failure));
  });

  it("puts the test runner in the brief only when one is configured", async () => {
    const withRunner = await setup({
      config: {
        ...plannerConfig(),
        test_runner: { command: ["vitest", "run"] },
      },
      planner: tree,
    });
    await planInWorkspace(withRunner.context, request({ max_nodes: 1 }));
    const text = withRunner.briefs.get("plan-1")![0]!;
    expect(text).toContain("## Workspace");
    expect(text).toContain("Tests run with `vitest run`");
    const without = await setup({ planner: tree });
    await planInWorkspace(without.context, request({ max_nodes: 1 }));
    const bare = without.briefs.get("plan-1")![0]!;
    expect(bare).not.toContain("## Workspace");
    expect(bare).not.toContain("Tests run with");
  });

  it("passes the probe's differential test command into the brief", async () => {
    const withDiff = await setup({ planner: tree });
    const diffCommand = () => [
      "/n/node",
      "/r/scripts/ia.mjs",
      "invention-diff",
    ];
    const context = {
      ...withDiff.context,
      probe: { ...withDiff.context.probe, diffCommand },
    };
    await planInWorkspace(context, request({ max_nodes: 1 }));
    expect(withDiff.briefs.get("plan-1")![0]!).toContain(
      'The differential test runner on this machine is ["/n/node","/r/scripts/ia.mjs","invention-diff"]',
    );
    const without = await setup({ planner: tree });
    await planInWorkspace(without.context, request({ max_nodes: 1 }));
    expect(without.briefs.get("plan-1")![0]!).not.toContain("on this machine");
  });

  describe("concurrency", () => {
    /** A planner run that resolves only when `n` runs are in flight at once. */
    const barrier = (n: number) => {
      let inFlight = 0;
      let peak = 0;
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      const enter = async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        if (inFlight >= n) open();
        await Promise.race([gate, new Promise((r) => setTimeout(r, 300))]);
        inFlight -= 1;
      };
      return { enter, peak: () => peak };
    };
    const withBarrier = async (over: Record<string, unknown>, n: number) => {
      const gate = barrier(n);
      const made = await setup({
        config: plannerConfig(over),
        planner: tree,
      });
      const inner = made.runTest.getMockImplementation()!;
      made.runTest.mockImplementation(async (ws, command) => {
        const id = /plan-([\d.]+)\.md$/u.exec(command.at(-1)!)![1]!;
        if (id !== "1") await gate.enter();
        return inner(ws, command);
      });
      return { ...made, gate };
    };

    it("plans both children of a split at once", async () => {
      const { context, gate } = await withBarrier({ concurrency: 2 }, 2);
      const result = await planInWorkspace(context, request());
      expect(gate.peak()).toBe(2);
      expect(planned(result).map((p) => p.node_id)).toEqual(
        expect.arrayContaining(["1", "1.1", "1.2"]),
      );
      expect(planned(result)[0]?.node_id).toBe("1");
      expect(planned(result)).toHaveLength(3);
    });

    it("never overlaps with concurrency 1 and keeps pre-order", async () => {
      const { context, gate } = await withBarrier({ concurrency: 1 }, 2);
      const result = await planInWorkspace(context, request());
      expect(gate.peak()).toBe(1);
      expect(planned(result).map((p) => p.node_id)).toEqual([
        "1",
        "1.1",
        "1.2",
      ]);
    });

    it("starts no more than max_nodes in one call", async () => {
      const { context, runTest } = await setup({
        config: plannerConfig({ concurrency: 3 }),
        planner: tree,
      });
      const result = await planInWorkspace(context, request({ max_nodes: 2 }));
      expect(planned(result)).toHaveLength(2);
      expect(runTest).toHaveBeenCalledTimes(2);
    });

    it("lets a refusal in one worker leave the other running", async () => {
      const planner: Planner = (title) => {
        if (title === "T") return answer(split);
        return title === "Left" ? "not json" : answer(unit(["b.ts"]));
      };
      const { context, ledger } = await setup({
        config: plannerConfig({ concurrency: 2, attempts: 1 }),
        planner,
      });
      const result = await planInWorkspace(context, request());
      const byId = new Map(planned(result).map((p) => [p.node_id, p]));
      expect(byId.get("1.1")?.decided).toBeNull();
      expect(byId.get("1.2")?.decided).toBe("buildable");
      expect(inventionStatuses(ledger()).get("1.2")).toBe("ready_to_build");
    });
  });
});

describe("planInWorkspace briefs and spend", () => {
  it("puts prior-art candidates in the brief only when the probe has a priorArt port", async () => {
    const candidate = {
      source: {
        kind: "package",
        ecosystem: "npm",
        name: "zod",
        version: "4.1.0",
      },
      provides: "schema validation",
      why: "covers the node's job",
    };
    const withPort = await setup({ planner: tree });
    const priorArt = vi.fn(async () => ok([candidate]));
    const probe = Object.assign(withPort.context.probe, { priorArt });
    expect(probe.priorArt).toBe(priorArt);
    await planInWorkspace(withPort.context, request({ max_nodes: 1 }));
    expect(priorArt).toHaveBeenCalledTimes(1);
    const text = withPort.briefs.get("plan-1")![0]!;
    expect(text).toContain("## Prior-art candidates");
    expect(text).toContain("schema validation");
    const without = await setup({ planner: tree });
    await planInWorkspace(without.context, request({ max_nodes: 1 }));
    expect(without.briefs.get("plan-1")![0]!).not.toContain("Prior-art");
  });

  it("puts the failure in the brief only when the node has a previous failure", async () => {
    const reopened = await setup({ planner: tree });
    await planInWorkspace(
      reopened.context,
      request({ max_nodes: 1 }),
      undefined,
      { previous: new Map([["1", "the build broke on x"]]) },
    );
    const text = reopened.briefs.get("plan-1")![0]!;
    expect(text).toContain("## The last decision failed");
    expect(text).toContain("the build broke on x");
    const fresh = await setup({ planner: tree });
    await planInWorkspace(fresh.context, request({ max_nodes: 1 }));
    expect(fresh.briefs.get("plan-1")![0]!).not.toContain(
      "last decision failed",
    );
  });

  it("keeps the spend of earlier runs when a later brief cannot be written, and has none otherwise", async () => {
    const cost = { usd: 0.25, runs: 1, input_tokens: 5, output_tokens: 1 };
    const refused: Planner = () =>
      answer({ ...unit(["a.ts"]), estimated_loc: 500 });
    const failing = async (okWrites: number) => {
      const made = await setup({ planner: refused, cost });
      const store = made.context.store;
      const write = store.writeBrief!.bind(store);
      let n = 0;
      (store as { writeBrief: unknown }).writeBrief = async (
        ...args: Parameters<typeof write>
      ) =>
        (n += 1) > okWrites
          ? err(
              new AnalysisInputError("plan", { userMessage: "disk full" }, []),
            )
          : write(...args);
      const result = await planInWorkspace(
        made.context,
        request({ max_nodes: 1 }),
      );
      return planned(result)[0]!;
    };
    const late = await failing(1);
    expect(late.attempts).toBe(1);
    expect(late.reason).toContain("disk full");
    expect(late.spend).toEqual(cost);
    const early = await failing(0);
    expect(early.attempts).toBe(0);
    expect("spend" in early).toBe(false);
  });
});

describe("planInWorkspace small leaves", () => {
  it("tells the planner the small-leaf size only when the builder has a small model", async () => {
    const builder = {
      command: ["b"],
      concurrency: 1,
      timeout_ms: 1,
      attempts: 1,
    };
    const sized = async (over: Record<string, unknown>) => {
      const set = await setup({
        config: { ...plannerConfig(), builder: { ...builder, ...over } },
        planner: tree,
      });
      await planInWorkspace(set.context, request({ max_nodes: 1 }));
      return set.briefs.get("plan-1")![0]!;
    };
    expect(await sized({ small_model: "haiku", small_loc: 25 })).toContain(
      "at most 25 non-blank lines",
    );
    expect(await sized({ small_model: "haiku" })).toContain(
      "at most 40 non-blank lines",
    );
    expect(await sized({})).not.toContain("## Small leaves");
  });

  it("tells the planner the size the small model's record earns, as dispatch uses", async () => {
    const set = await setup({
      config: {
        ...plannerConfig(),
        builder: {
          command: ["b"],
          concurrency: 1,
          timeout_ms: 1,
          attempts: 1,
          small_model: "haiku",
          small_loc: 60,
        },
      },
      planner: tree,
      history: {
        planner: { usd: 0, runs: 0 },
        builder: { usd: 1, runs: 10 },
        builder_by_model: { haiku: { usd: 1, runs: 10, passed: 9 } },
      },
    });
    await planInWorkspace(set.context, request({ max_nodes: 1 }));
    // The general leaf rule also says "at most 120", so pin the small-leaf sentence itself.
    expect(set.briefs.get("plan-1")![0]!).toContain(
      "Leaves of at most 120 non-blank lines are built by a cheaper model.",
    );
  });
});

describe("planInWorkspace end-to-end gaps", () => {
  it("reports a top split whose second part depends on its first and has no integration tests", async () => {
    const sequential: Planner = (title) => {
      if (title === "T") return answer(split);
      if (title === "Left") return answer(unit(["a.ts"]));
      return answer({ ...unit(["b.ts"]), depends_on: ["1.1"] });
    };
    const set = await setup({ planner: sequential });
    const result = await planInWorkspace(set.context, request());
    if (!result.ok) throw result.error;
    expect(result.value.limitations).toEqual([
      expect.stringContaining(
        'Split 1 ("T") runs Right on top of Left, but nothing tests the two together',
      ),
    ]);
    const independent = await setup({ planner: tree });
    const clean = await planInWorkspace(independent.context, request());
    expect(clean.ok && clean.value.limitations).toBeFalsy();
  });
});

describe("planInWorkspace leaves that use another leaf's file", () => {
  it("refuses such a decision and retries with the reason, then accepts a fixed one", async () => {
    const naming: Planner = (title, call) => {
      if (title === "T") return answer(split);
      if (title === "Left") return answer(unit(["src/a.mjs"]));
      return call === 1
        ? answer({ ...unit(["src/b.mjs"]), interface: "adds g to src/a.mjs" })
        : answer({
            ...unit(["src/b.mjs"]),
            interface: "imports f from src/a.mjs",
            depends_on: ["1.1"],
          });
    };
    const set = await setup({ planner: naming });
    const result = await planInWorkspace(set.context, request());
    if (!result.ok) throw result.error;
    const right = result.value.planned?.find((p) => p.node_id === "1.2");
    expect(right).toMatchObject({ decided: "buildable", attempts: 2 });
    expect(set.briefs.get("plan-1.2")!.at(-1)!).toContain(
      "This leaf uses src/a.mjs, which node 1.1 owns; add 1.1 to depends_on",
    );
  });
});

it("hands an unresolved mechanism back to the host without launching an isolated planner", async () => {
  const { context, runTest, ledger } = await setup({ planner: tree });
  const plannedTree = await planInWorkspace(context, request());
  if (!plannedTree.ok) throw plannedTree.error;
  await context.store.write(
    WS,
    { ...ledger(), architecture_first: true },
    "plan_invention",
  );
  runTest.mockClear();
  for (const apply of [false, true]) {
    const outcome = await planInWorkspace(context, request({ apply }));
    if (!outcome.ok) throw outcome.error;
    expect(outcome.value.planned).toEqual([]);
    expect(outcome.value.next.guidance).toContain("REA");
  }
  expect(runTest).not.toHaveBeenCalled();
});
