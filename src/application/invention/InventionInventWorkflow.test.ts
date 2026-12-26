import { describe, expect, it, vi } from "vitest";

import {
  EMPTY_COST_HISTORY,
  type InventionCostHistory,
} from "../../domain/invention/inventionCostHistory.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import { inventInputSchema } from "../../domain/invention/inventionInventRequests.js";
import {
  stalledNote,
  type RunFault,
} from "../../domain/invention/inventionRunFault.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import {
  heldLeafNotes,
  INVENTION_STOPPED,
} from "../../domain/invention/inventionRunOwners.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { testNotRunIssue } from "../../domain/invention/inventionDecisionFault.js";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { inventInWorkspace } from "./InventionInventWorkflow.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "derived", reference: "r" }],
};
const split = {
  kind: "split",
  glue: "join",
  integration: "none",
  children: [
    { title: "Left", goal: "l" },
    { title: "Right", goal: "r" },
  ],
};
const unit = (files: string[]) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 20,
  depends_on: [],
  files,
});
const answer = (decision: unknown) => JSON.stringify({ knowledge, decision });
const pass: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const fileOf = (title: string) => (title === "Left" ? "a.ts" : "b.ts");
const tree = (title: string) =>
  answer(title === "Left" || title === "Right" ? unit([fileOf(title)]) : split);

interface Options {
  planner?: (title: string, brief: string) => string | null;
  builderFails?: boolean;
  /** Decides from the build brief whether the builder passes. */
  builder?: (brief: string) => boolean;
  config?: InventionWorkspaceConfig;
  rounds?: number;
  preexisting?: boolean;
  /** Files a failing builder leaves in the workspace. */
  leftovers?: string[];
  /** USD each planner or builder run costs; none when absent. */
  runUsd?: number;
  /** The remembered cost history; unusable text in `problem` stands for a corrupt file. */
  history?: InventionCostHistory;
  historyProblem?: string;
  /** This command cannot be spawned. */
  missing?: "planner" | "builder";
  /** The exit code of the whole-suite run (the runner command without file arguments). */
  wholeSuiteExit?: number;
  /** While this returns true the leaves' test command cannot be spawned. */
  testNotRun?: () => boolean;
  /** The exit code of every `glue-test` run, a split's integration test; it passes when absent. */
  glueExit?: number;
}

const config = (): InventionWorkspaceConfig => ({
  test_runner: { command: ["vitest", "run"] },
  planner: { command: ["planner"], timeout_ms: 1000, attempts: 1 },
  builder: {
    command: ["builder"],
    concurrency: 1,
    timeout_ms: 1000,
    attempts: 1,
  },
});

const setup = (options: Options = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const briefs = new Map<string, string[]>();
  const tests = new Set<string>();
  const workspaceFiles = new Set(["README.md"]);
  let claims: InventionClaim[] = [];
  let stored = options.config ?? config();
  const owed = new Set<string>();
  let costs: InventionCostHistory = options.history ?? EMPTY_COST_HISTORY;
  const store = {
    readCostHistory: async () =>
      ok({
        history: costs,
        ...(options.historyProblem !== undefined && {
          problem: options.historyProblem,
        }),
      }),
    writeCostHistory: async (_ws: string, next: InventionCostHistory) => {
      costs = next;
      return ok(null);
    },
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(stored),
    writeConfig: async (_ws: string, next: InventionWorkspaceConfig) => {
      stored = next;
      return ok(null);
    },
    readClaims: async () => ok(claims),
    writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
      claims = [...next];
      return ok(null);
    },
    writeBrief: async (_ws: string, id: string, text: string) => {
      briefs.set(id, [...(briefs.get(id) ?? []), text]);
      return ok(`/briefs/${id}.md`);
    },
    takePlanAnswer: async () => ok(null),
    takeRunCost: async (_ws: string, id: string) =>
      ok(
        owed.delete(id) && options.runUsd !== undefined
          ? { usd: options.runUsd, runs: 1, input_tokens: 4, output_tokens: 1 }
          : null,
      ),
  } as unknown as InventionLedgerStore;
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) => {
    const last = command.at(-1)!;
    if (command[0] === options.missing)
      return err(
        new AnalysisInputError("test", { userMessage: "spawn ENOENT" }),
      );
    if (command[0] === "planner") {
      const id = /plan-([\d.]+)\.md$/u.exec(last)![1]!;
      owed.add(`plan-${id}`);
      const text = briefs.get(`plan-${id}`)!.at(-1)!;
      const title = /^# Plan node [\d.]+: (.+)$/mu.exec(text)![1]!;
      const planned = (options.planner ?? tree)(title, text);
      return ok(
        planned === null
          ? { ...pass, exit_code: 1, output_tail: "no idea" }
          : { ...pass, output_tail: planned },
      );
    }
    if (command[0] === "vitest" && command.length === 2)
      return ok({
        ...pass,
        exit_code: options.wholeSuiteExit ?? 0,
        output_tail: "FAIL src/a.test.ts",
      });
    if (command[0] === "vitest" && options.testNotRun?.() === true)
      return err(
        new AnalysisInputError(
          "submit_invention_build",
          {
            userMessage: 'The test command "vitest" did not run: spawn EACCES.',
          },
          [testNotRunIssue],
        ),
      );
    if (command[0] === "glue-test" && options.glueExit !== undefined)
      return ok({
        ...pass,
        exit_code: options.glueExit,
        output_tail: "glue broke",
      });
    if (command[0] === "builder") {
      const id = /\/briefs\/(.+)\.md$/u.exec(last)![1]!;
      owed.add(id);
      const brief = briefs.get(id)!.at(-1)!;
      if (options.builderFails === true || options.builder?.(brief) === false) {
        for (const file of options.leftovers ?? []) workspaceFiles.add(file);
        return ok({ ...pass, exit_code: 1, output_tail: "build broke" });
      }
      tests.add("a.test.ts").add("b.test.ts");
    }
    return ok(pass);
  });
  const probe = {
    measure: async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    runTest,
    redCheck: async () => ok({ ...pass, exit_code: 1 }),
    listTests: async () => ok([...tests]),
    listFiles: async () => ok([...workspaceFiles].sort()),
    removeFiles: async (_ws: string, paths: readonly string[]) => {
      for (const path of paths) workspaceFiles.delete(path);
      return ok([...paths]);
    },
    imports: async () => ok(new Map<string, readonly string[]>()),
    runnerFacts: async () =>
      ok({
        files: ["package.json"],
        packageJson: { devDependencies: { vitest: "1" } },
      }),
  } as unknown as InventionBuildProbe;
  const events: InventionProgressEvent[] = [];
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
    progress: (event) => events.push(event),
  };
  return {
    context,
    events,
    runTest,
    config: () => stored,
    costs: () => costs,
    ledgers,
    briefs,
    workspaceFiles,
  };
};

const input = (over: Record<string, unknown> = {}) =>
  inventInputSchema.parse({ workspace: WS, name: "T", goal: "g", ...over });

const invent = async (over: Record<string, unknown>, options: Options = {}) => {
  const env = setup(options);
  const result = await inventInWorkspace(env.context, input(over));
  if (!result.ok) throw result.error;
  return { ...env, value: result.value };
};

describe("inventInWorkspace", () => {
  it("goes from nothing to a complete, verified invention", async () => {
    const { value, events } = await invent({});
    expect(value.phase).toBe("complete");
    expect(value.verification).toEqual({ ok: true, problems: [] });
    expect(value.limitations).toEqual([]);
    expect(value.planned?.map((p) => [p.node_id, p.decided])).toEqual([
      ["1", "split"],
      ["1.1", "buildable"],
      ["1.2", "buildable"],
    ]);
    expect(
      value.dispatched
        ?.filter((d) => d.passed)
        .map((d) => d.node_id)
        .sort(),
    ).toEqual(["1.1", "1.2"]);
    expect(events.map((e) => e.event)).toEqual(
      expect.arrayContaining(["round", "planning", "building", "verified"]),
    );
    expect(events.some((e) => e.operation === "invent")).toBe(true);
  });

  it("resumes an existing invention without starting it again", async () => {
    const env = setup();
    const first = await inventInWorkspace(
      env.context,
      input({ rounds: 1, max_nodes: 1 }),
    );
    expect(first.ok && first.value.phase).not.toBe("complete");
    const second = await inventInWorkspace(env.context, input());
    if (!second.ok) throw second.error;
    expect(second.value.phase).toBe("complete");
    expect(second.value.planned?.map((p) => p.node_id)).toEqual(["1.1", "1.2"]);
  });

  it("stops with a limitation when the planner always refuses", async () => {
    const { value, runTest } = await invent({}, { planner: () => null });
    expect(value.phase).not.toBe("complete");
    expect(value.planned).toEqual([
      expect.objectContaining({ node_id: "1", decided: null }),
    ]);
    expect(value.limitations?.join("\n")).toMatch(/Node 1: planner refused/u);
    expect(value.limitations?.[0]).toMatch(/no progress/u);
    expect(runTest).toHaveBeenCalledTimes(1);
  });

  it("reports the build reason when a builder always fails, after replanning each leaf twice", async () => {
    const { value } = await invent({}, { builderFails: true });
    expect(value.phase).not.toBe("complete");
    expect(value.dispatched?.every((d) => !d.passed)).toBe(true);
    expect(value.limitations?.join("\n")).toMatch(
      /Node 1\.1: build failed.*\(after 2 replan\(s\)\).*build broke/su,
    );
    expect(value.planned?.filter((p) => p.node_id === "1.1")).toHaveLength(3);
  });

  it("reopens a leaf whose build failed and replans it with the failure in the brief", async () => {
    const failed = "## The last decision failed";
    const { value, briefs, events } = await invent(
      {},
      {
        // The first plan of Left names a file the builder cannot build; told why, it fixes it.
        planner: (title, brief) =>
          title === "Left" && !brief.includes(failed)
            ? answer(unit(["wrong.ts"]))
            : tree(title),
        builder: (brief) => !brief.includes("wrong.ts"),
      },
    );
    expect(value.phase).toBe("complete");
    expect(value.limitations).toEqual([]);
    expect(value.planned?.map((p) => p.node_id)).toEqual([
      "1",
      "1.1",
      "1.2",
      "1.1",
    ]);
    const replan = briefs.get("plan-1.1")!.at(-1)!;
    expect(replan).toContain(failed);
    expect(replan).toContain("build broke");
    expect(replan).toContain("Tests run with `vitest run`");
    expect(events.some((e) => e.event === "replanning")).toBe(true);
  });

  it("does not reopen in the last round, nor a node it did not plan", async () => {
    const env = setup({ builderFails: true });
    const first = await inventInWorkspace(
      env.context,
      input({ rounds: 1, max_nodes: 3 }),
    );
    if (!first.ok) throw first.error;
    // No round is left to replan in, so the decisions and the reason stay.
    expect(first.value.ready_to_build).toEqual(["1.1", "1.2"]);
    // A second run did not plan 1.1 or 1.2, so it leaves their decisions alone.
    const second = await inventInWorkspace(env.context, input({ rounds: 2 }));
    if (!second.ok) throw second.error;
    expect(second.value.planned).toEqual([]);
    expect(second.value.limitations?.join("\n")).not.toMatch(/replan/u);
  });

  it("respects rounds", async () => {
    const { value } = await invent(
      { rounds: 1 },
      { planner: (t) => (t === "T" ? answer(split) : tree(t)) },
    );
    expect(value.phase).toBe("complete");
    const limited = await invent({ rounds: 1, max_nodes: 1 });
    expect(limited.value.phase).not.toBe("complete");
    expect(limited.value.limitations?.[0]).toMatch(/1 round\(s\) ran out/u);
  });

  it("writes the claude presets when nothing configures a planner or builder", async () => {
    const env = setup({ config: {} });
    await inventInWorkspace(env.context, input({ rounds: 1 }));
    expect(env.config().planner?.preset).toBe("claude");
    expect(env.config().builder?.preset).toBe("claude");
    expect(env.config().test_runner?.command).toEqual(["npx", "vitest", "run"]);
  });

  it("writes given planner and builder over the config", async () => {
    const env = setup();
    await inventInWorkspace(
      env.context,
      input({
        rounds: 1,
        planner: { preset: "claude", model: "opus" },
        builder: { preset: "claude", model: "haiku" },
      }),
    );
    expect(env.config().planner?.model).toBe("opus");
    expect(env.config().builder?.model).toBe("haiku");
    expect(env.config().test_runner).toBeDefined();
  });

  it("builds a split whose glue has its own integration test", async () => {
    const glued = {
      ...split,
      integration: "tests",
      test_command: ["glue-test"],
    };
    const { value, runTest } = await invent(
      {},
      {
        planner: (title) =>
          answer(
            title === "Left" || title === "Right"
              ? unit([fileOf(title)])
              : glued,
          ),
      },
    );
    expect(value.phase).toBe("complete");
    expect(value.limitations).toEqual([]);
    expect(
      runTest.mock.calls.filter(([, command]) => command[0] === "glue-test"),
    ).toHaveLength(1);
    expect(
      (value.dispatched ?? []).filter((entry) => entry.glue === true),
    ).toEqual([{ node_id: "1", attempts: 1, passed: true, glue: true }]);
  });
});

describe("inventInWorkspace small model passes", () => {
  it("omits small_model_passes when the small model never ran", async () => {
    const base = config();
    const withSmall = {
      ...base,
      builder: { ...base.builder!, small_model: "haiku" },
    };
    const { value } = await invent({}, { config: withSmall });
    expect(value.small_model_passes).toBeUndefined();
  });
});

describe("inventInWorkspace spend", () => {
  it("reports the total spend and stops before dispatch once the budget is spent", async () => {
    const free = await invent({}, { runUsd: 0.4 });
    expect(free.value.phase).toBe("complete");
    expect(free.value.spend).toEqual({
      usd: expect.closeTo(2, 5),
      runs: 5,
      input_tokens: 20,
      output_tokens: 5,
    });
    // No run starts whose estimate would cross the budget: after the root (0.60), a second
    // planner run at about 0.60 would make 1.20, so IA stops at 0.60 and names the estimate.
    const capped = await invent({ max_usd: 1 }, { runUsd: 0.6 });
    expect(capped.value.phase).not.toBe("complete");
    expect(capped.value.limitations?.[0]).toBe(
      "The next claude run would cost about $0.60, and the spend is $0.60 of the $1.00 budget, so IA stopped.",
    );
    expect(capped.value.dispatched).toEqual([]);
    expect(capped.value.spend?.runs).toBe(1);
    expect(capped.runTest).toHaveBeenCalledTimes(1);
    // Spent past the budget outright, the plain limitation stays.
    const spentOut = await invent({ max_usd: 0.5 }, { runUsd: 0.6 });
    expect(spentOut.value.limitations?.[0]).toBe(
      "The claude spend reached $0.60 of the $0.50 budget, so IA stopped.",
    );
  });

  it("runs on while under budget and omits spend when nothing was spent", async () => {
    const under = await invent({ max_usd: 10 }, { runUsd: 0.4 });
    expect(under.value.phase).toBe("complete");
    expect(under.value.limitations).toEqual([]);
    const plain = await invent({ max_usd: 0.5 });
    expect(plain.value.phase).toBe("complete");
    expect(plain.value.spend).toBeUndefined();
  });
});

describe("inventInWorkspace cleanup", () => {
  it("removes the failed plan's files and preserves unrelated writes through replanning", async () => {
    const failed = "## The last decision failed";
    const { value, workspaceFiles } = await invent(
      {},
      {
        planner: (title, brief) =>
          title === "Left" && !brief.includes(failed)
            ? answer(unit(["wrong.ts", "wrong.test.ts"]))
            : tree(title),
        builder: (brief) => !brief.includes("wrong.ts"),
        leftovers: ["wrong.ts", "wrong.test.ts", "wc.py", "test_wc.py"],
      },
    );
    expect(value.phase).toBe("complete");
    expect([...workspaceFiles].sort()).toEqual([
      "README.md",
      "test_wc.py",
      "wc.py",
    ]);
    expect(value.removed).toEqual(["wrong.test.ts", "wrong.ts"]);
    expect(value.dispatched?.find((row) => !row.passed)).toMatchObject({
      node_id: "1.1",
      removed: ["wrong.test.ts", "wrong.ts"],
      unattributed: ["test_wc.py", "wc.py"],
    });
  });
});

describe("inventInWorkspace remembered costs", () => {
  const remembered: InventionCostHistory = {
    planner: { usd: 1.2, runs: 2 },
    builder: { usd: 0, runs: 0 },
  };

  it("starts no planner run whose remembered estimate crosses the budget", async () => {
    const run = await invent(
      { max_usd: 0.5 },
      { history: remembered, runUsd: 0.1 },
    );
    expect(run.runTest).not.toHaveBeenCalled();
    expect(run.value.planned).toEqual([]);
    expect(run.value.limitations?.[0]).toBe(
      "The next claude run would cost about $0.60, and the spend is $0.00 of the $0.50 budget, so IA stopped.",
    );
    // Without the history the same run starts a planner run.
    const fresh = await invent({ max_usd: 0.5 }, { runUsd: 0.1 });
    expect(fresh.value.planned?.length).toBeGreaterThan(0);
  });

  it("names the budget when only planning is left, though builder runs are cheaper", async () => {
    // From a real run: planner runs about $1.07, builder runs $0.41, budget $0.54, nothing to build yet.
    const run = await invent(
      { max_usd: 0.54 },
      {
        history: {
          planner: { usd: 3.22, runs: 3 },
          builder: { usd: 0.82, runs: 2 },
        },
        runUsd: 0.1,
      },
    );
    expect(run.runTest).not.toHaveBeenCalled();
    expect(run.value.limitations?.[0]).toBe(
      "The next claude run would cost about $1.07, and the spend is $0.00 of the $0.54 budget, so IA stopped.",
    );
  });

  it("adds this run's runs and dollars per kind to the history", async () => {
    const run = await invent({}, { history: remembered, runUsd: 0.4 });
    expect(run.value.phase).toBe("complete");
    const spent = run.value.spend!;
    const planned = run.value.planned!.length;
    expect(run.costs().planner.runs).toBe(2 + planned);
    expect(run.costs().planner.usd).toBeCloseTo(1.2 + planned * 0.4, 5);
    expect(run.costs().builder.runs).toBe(spent.runs - planned);
    expect(run.costs().builder.usd).toBeCloseTo(
      (spent.runs - planned) * 0.4,
      5,
    );
  });

  it("reports spend_by_kind adding up to spend, split by planned and dispatched entries", async () => {
    const run = await invent({}, { runUsd: 0.4 });
    const { spend, spend_by_kind: kinds } = run.value;
    const planned = run.value.planned!.length;
    expect(kinds!.planner.runs).toBe(planned);
    expect(kinds!.planner.usd).toBeCloseTo(planned * 0.4, 5);
    expect(kinds!.builder.runs).toBe(spend!.runs - planned);
    expect(kinds!.builder.runs).toBeGreaterThan(0);
    expect(kinds!.planner.usd + kinds!.builder.usd).toBeCloseTo(spend!.usd, 9);
    expect(kinds!.planner.input_tokens + kinds!.builder.input_tokens).toBe(
      spend!.input_tokens,
    );
  });

  it("reports no spend_by_kind when nothing reported a cost", async () => {
    const run = await invent({}, {});
    expect(run.value).not.toHaveProperty("spend");
    expect(run.value).not.toHaveProperty("spend_by_kind");
  });

  it("still records the spend when the budget stopped the run", async () => {
    const run = await invent({ max_usd: 1 }, { runUsd: 0.6 });
    expect(run.costs().planner).toEqual({
      usd: expect.closeTo(0.6, 5),
      runs: 1,
    });
    expect(run.costs().builder).toEqual({ usd: 0, runs: 0 });
  });

  it("reports a corrupt history once and carries on", async () => {
    const problem = "The cost history /x/costs.json is unusable (bad).";
    const run = await invent({}, { historyProblem: problem, runUsd: 0.1 });
    expect(run.value.phase).toBe("complete");
    expect(run.value.limitations).toEqual([problem]);
  });
});

describe("inventInWorkspace dispatch and progress details", () => {
  it("stops after one round without progress even with rounds 20", async () => {
    const { value, events } = await invent(
      { rounds: 20 },
      { planner: () => null },
    );
    expect(value.limitations?.[0]).toMatch(/no progress/u);
    expect(events.filter((e) => e.event === "round")).toHaveLength(1);
  });

  it("stops the round after the first dispatch call that builds nothing", async () => {
    const { value, events } = await invent({});
    expect(value.phase).toBe("complete");
    // One call builds both leaves, the next builds nothing and ends the round.
    const building = events.filter((e) => e.event === "building");
    expect(building.map((e) => e.done)).toEqual([2, 2]);
  });

  it("asks each dispatch call for at most 50 leaves", async () => {
    const span = (title: string) =>
      /^n(\d+)-(\d+)$/u.exec(title) ?? ["", "0", "52"];
    const planner = (title: string) => {
      const [, lo, hi] = span(title).map(Number) as [number, number, number];
      if (hi - lo === 1) return answer(unit([`f${lo}.ts`]));
      const mid = Math.floor((lo + hi) / 2);
      return answer({
        kind: "split",
        glue: "join",
        integration: "none",
        children: [
          { title: `n${lo}-${mid}`, goal: "l" },
          { title: `n${mid}-${hi}`, goal: "r" },
        ],
      });
    };
    const { events } = await invent({ rounds: 1, max_nodes: 200 }, { planner });
    const totals = events
      .filter((e) => e.operation === "dispatch_invention")
      .map((e) => e.total);
    expect(totals.length).toBeGreaterThan(0);
    expect(Math.max(...totals)).toBe(50);
  });

  it("reports the verified event as one of one when verification passes", async () => {
    const { events, value } = await invent({});
    expect(value.verification?.ok).toBe(true);
    const verified = events.filter((e) => e.event === "verified");
    expect(verified).toHaveLength(1);
    expect(verified[0]).toEqual(expect.objectContaining({ done: 1, total: 1 }));
  });
});

describe("inventInWorkspace with a command that cannot start", () => {
  it("stops with the could-not-start limitation instead of no progress when the planner is missing", async () => {
    const { value, runTest } = await invent({}, { missing: "planner" });
    expect(value.planned).toEqual([
      expect.objectContaining({ node_id: "1", attempts: 0, not_started: true }),
    ]);
    expect(value.limitations?.[0]).toMatch(
      /^Node 1: the planner could not start \(.*spawn ENOENT.*\), so IA stopped; fix it and rerun\.$/u,
    );
    expect(value.limitations?.join("\n")).not.toMatch(/no progress/u);
    expect(runTest).toHaveBeenCalledTimes(1);
  });

  it("stops without replanning a leaf whose builder could not start", async () => {
    const { value, runTest } = await invent({}, { missing: "builder" });
    expect(value.dispatched?.every((d) => d.not_started === true)).toBe(true);
    expect(value.limitations?.[0]).toMatch(
      /the builder could not start \(.*spawn ENOENT/u,
    );
    expect(value.limitations?.join("\n")).not.toMatch(/no progress/u);
    expect(value.planned?.filter((p) => p.node_id === "1.1")).toHaveLength(1);
    expect(
      runTest.mock.calls.filter((c) => c[1][0] === "planner"),
    ).toHaveLength(3);
  });
});

describe("inventInWorkspace run faults", () => {
  const now = () => new Date("2030-01-01T00:00:00Z");
  const limit = {
    class: "provider_limit",
    retry_at: "2030-01-01T00:01:00Z",
  } as const;

  const stalled = async (
    over: Record<string, unknown>,
    fault: RunFault = limit,
  ) => {
    let pending = false;
    let first = true;
    const env = setup({
      planner: () => answer(unit(["a.ts"])),
      builder: () => {
        pending = first;
        first = false;
        return !pending;
      },
    });
    const rows: InventionRunRow[] = [];
    const sleep = vi.fn(async () => {});
    const store: InventionLedgerStore = {
      ...env.context.store,
      takeRunFault: async () => {
        const taken = pending ? fault : null;
        pending = false;
        return ok(taken);
      },
      appendRunRows: async (_ws, added) => {
        rows.push(...added);
        return ok(null);
      },
    };
    const result = await inventInWorkspace(
      { ...env.context, store },
      input(over),
      undefined,
      { now, sleep },
    );
    if (!result.ok) throw result.error;
    return { value: result.value, sleep, rows, events: env.events };
  };

  it("ends with the stall, keeping the decision and the builder row", async () => {
    const { value, sleep } = await stalled({});
    expect(value.limitations?.[0]).toBe(stalledNote("1", limit));
    expect(value.dispatched).toMatchObject([{ passed: false, stalled: limit }]);
    expect(value.planned).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("waits for reset, retries without replanning and journals each entry once", async () => {
    const { value, sleep, rows, events } = await stalled({
      wait_limit_minutes: 2,
    });
    expect(sleep).toHaveBeenCalledExactlyOnceWith(90_000, undefined);
    expect(value.phase).toBe("complete");
    expect(value.limitations).toEqual([]);
    expect(events.map((event) => event.event)).toContain("waiting");
    expect(rows.map((row) => [row.kind, row.ok])).toEqual([
      ["planner", true],
      ["builder", false],
      ["builder", true],
    ]);
  });

  it("does not sleep without a usable retry time or a remaining round", async () => {
    const wait = { wait_limit_minutes: 2 };
    for (const run of [
      await stalled(wait, { ...limit, retry_at: "2030-01-01T01:01:00Z" }),
      await stalled(wait, { class: "provider_limit" }),
      await stalled({ ...wait, rounds: 1 }),
    ]) {
      expect(run.value.dispatched).toHaveLength(1);
      expect(run.sleep).not.toHaveBeenCalled();
    }
  });
});

describe("inventInWorkspace between starts", () => {
  it("does not start a planner below the memory floor", async () => {
    const env = setup();
    const failure = new AnalysisInputError("invent", {
      userMessage: "Low memory.",
    });
    const probe = {
      ...env.context.probe,
      resourceGate: async () => err(failure),
    };
    const result = await inventInWorkspace({ ...env.context, probe }, input());
    expect(result.ok && result.value.limitations?.[0]).toContain("Low memory.");
    expect(env.runTest).not.toHaveBeenCalled();
  });

  it("journals settled planning costs even when dispatch cannot read claims", async () => {
    const env = setup({ runUsd: 0.25 });
    const rows: InventionRunRow[] = [];
    const failure = new AnalysisInputError("dispatch_invention", {
      userMessage: "Could not read the claims.",
    });
    const store: InventionLedgerStore = {
      ...env.context.store,
      readClaims: async () => err(failure),
      appendRunRows: async (_ws, added) => {
        rows.push(...added);
        return ok(null);
      },
    };
    const result = await inventInWorkspace({ ...env.context, store }, input());
    expect(!result.ok && result.error).toBe(failure);
    expect(rows.map((row) => row.node_id)).toEqual(["1", "1.1", "1.2"]);
    expect(env.costs().planner).toMatchObject({ usd: 0.75, runs: 3 });
  });

  it("stops before planning when the operator has requested it", async () => {
    const env = setup();
    Object.assign(env.context.probe, { stopRequested: async () => true });
    const result = await inventInWorkspace(env.context, input());
    expect(result.ok && result.value.limitations?.[0]).toBe(INVENTION_STOPPED);
    expect(env.runTest).not.toHaveBeenCalled();
  });

  it("preserves planned rows when a changed build prevents dispatch", async () => {
    const env = setup({ runUsd: 0.25 });
    const reason = "The build changed.";
    Object.assign(env.context.probe, {
      buildSkew: () =>
        env.events.some((e) => e.event === "planning") ? reason : undefined,
    });
    const result = await inventInWorkspace(env.context, input());
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([]);
    expect(result.value.spend?.usd).toBe(0.75);
    expect(result.value.limitations?.[0]).toBe(reason);
  });

  it("uses planner spend to bound dispatch within the same round", async () => {
    const env = setup({ runUsd: 0.25, builderFails: true });
    const rows: InventionRunRow[] = [];
    const store: InventionLedgerStore = {
      ...env.context.store,
      readBudget: async () => ok({ ceiling_usd: 1 }),
      readRunRows: async () => ok({ rows }),
      appendRunRows: async (_ws, added) => {
        rows.push(...added);
        return ok(null);
      },
    };
    const result = await inventInWorkspace({ ...env.context, store }, input());
    if (!result.ok) throw result.error;
    expect(result.value.limitations?.[0]).toMatch(/budget/iu);
    expect(result.value.spend?.usd).toBe(1);
    expect(result.value.dispatched?.map((entry) => entry.node_id)).toEqual([
      "1.1",
    ]);
    expect(rows.map((row) => [row.kind, row.usd])).toEqual([
      ["planner", 0.25],
      ["planner", 0.25],
      ["planner", 0.25],
      ["builder", 0.25],
    ]);
    expect(
      env.events.filter((e) => e.operation === "invent" && e.event === "round"),
    ).toHaveLength(1);
  });

  it("keeps settled costs and reports an append failure without charging or starting again", async () => {
    const env = setup({ runUsd: 0.25 });
    const failure = new AnalysisInputError("invent", { userMessage: "ENOSPC" });
    const appendRunRows = vi.fn(async () => err(failure));
    const store = { ...env.context.store, appendRunRows };
    const result = await inventInWorkspace({ ...env.context, store }, input());
    if (!result.ok) throw result.error;
    expect(result.value.limitations?.[0]).toContain("ENOSPC");
    expect(result.value.spend?.usd).toBe(0.25);
    expect(env.costs().planner).toEqual({ usd: 0.25, runs: 1 });
    expect(appendRunRows).toHaveBeenCalledOnce();
    expect(env.runTest).toHaveBeenCalledOnce();
  });

  it("keeps dispatch's guidance for a live claim instead of suggesting a reopen", async () => {
    const env = setup({ planner: () => answer(unit(["a.ts"])) });
    const claim = {
      node_id: "1",
      agent: "Ada",
      claimed_at: "2026-01-01T00:00:00Z",
      expires_at: "2100-01-01T00:00:00Z",
    };
    const store = { ...env.context.store, readClaims: async () => ok([claim]) };
    const result = await inventInWorkspace({ ...env.context, store }, input());
    if (!result.ok) throw result.error;
    expect(result.value.dispatched).toEqual([]);
    expect(result.value.limitations).toContain(
      heldLeafNotes([claim], ["1"])[0],
    );
    expect(result.value.limitations?.join("\n")).not.toMatch(/reopen/u);
  });
});

describe("inventInWorkspace decision faults", () => {
  it("replans a leaf whose test command could not run, without a second builder attempt", async () => {
    let broken = true;
    const { value, briefs, runTest } = await invent(
      {},
      {
        config: {
          ...config(),
          builder: { ...config().builder!, attempts: 2 },
        },
        testNotRun: () => broken,
        planner: (title, brief) => {
          if (title === "Left" && brief.includes("did not run")) broken = false;
          return tree(title);
        },
      },
    );
    expect(value.phase).toBe("complete");
    const first = value.dispatched?.find((d) => d.node_id === "1.1");
    expect(first).toMatchObject({
      attempts: 1,
      passed: false,
      decision_fault: true,
    });
    const replan = briefs.get("plan-1.1")!.at(-1)!;
    expect(replan).toContain("## The last decision failed");
    expect(replan).toContain("did not run");
    expect(value.planned?.filter((p) => p.node_id === "1.1")).toHaveLength(2);
    const builds = runTest.mock.calls.filter(
      (c) => c[1][0] === "builder" && c[1].at(-1)!.endsWith("/1.1.md"),
    );
    expect(builds).toHaveLength(2);
  });

  it("reports a failing whole suite without calling the run clean", async () => {
    const { value, runTest } = await invent({}, { wholeSuiteExit: 1 });
    expect(value.whole_suite).toEqual({
      passed: false,
      exit_code: 1,
      output_tail: "FAIL src/a.test.ts",
    });
    expect(value.limitations).toContain(
      "The whole test suite failed (1): FAIL src/a.test.ts",
    );
    const whole = runTest.mock.calls.filter(
      (c) => c[1][0] === "vitest" && c[1].length === 2,
    );
    expect(whole).toHaveLength(1);
  });

  it("reports a passing whole suite and no limitation", async () => {
    const { value } = await invent({});
    expect(value.whole_suite?.passed).toBe(true);
    expect(value.limitations).toEqual([]);
  });
});

describe("inventInWorkspace with a failing glue test", () => {
  it("opts into one repair and charges its builder costs only once", async () => {
    const env = setup({
      runUsd: 0.25,
      glueExit: 1,
      planner: (title) =>
        title === "T"
          ? answer({
              ...split,
              integration: "tests",
              test_command: ["glue-test"],
            })
          : tree(title),
    });
    const snapshotFiles = async () =>
      ok({ restore: async () => ok([]), changed: async () => ok([]) });
    const rows: InventionRunRow[] = [];
    const context = {
      ...env.context,
      store: {
        ...env.context.store,
        appendRunRows: async (
          _ws: string,
          batch: readonly InventionRunRow[],
        ) => {
          rows.push(...batch);
          return ok(null);
        },
      },
      probe: { ...env.context.probe, snapshotFiles },
    };
    const result = await inventInWorkspace(
      context,
      input({ repair: true, rounds: 1 }),
    );
    if (!result.ok) throw result.error;
    const { repair, spend, spend_by_kind: kinds } = result.value;
    const node = repair?.nodes[0];
    expect(node).toMatchObject({ node_id: "1", repaired: false });
    expect(node?.spend?.usd).toBeGreaterThan(0);
    expect(kinds?.builder.usd).toBe(0.5 + node!.spend!.usd);
    expect(env.costs().builder.usd).toBe(kinds?.builder.usd);
    expect(spend?.usd).toBe(1.25 + node!.spend!.usd);
    expect(
      rows.filter((row) => row.operation === "repair_invention"),
    ).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "glue")).toHaveLength(1);
    expect(rows.reduce((sum, row) => sum + (row.usd ?? 0), 0)).toBe(spend?.usd);
    expect(result.value.dispatched?.filter((row) => row.glue)).toHaveLength(1);
  });

  it("records one glue build per round despite a configured retry and never replans the split", async () => {
    const glued = {
      ...split,
      integration: "tests",
      test_command: ["glue-test"],
    };
    const { value, runTest, events, ledgers } = await invent(
      {},
      {
        config: { ...config(), test_limits: { retries: 1 } },
        glueExit: 1,
        planner: (title) =>
          answer(
            title === "Left" || title === "Right"
              ? unit([fileOf(title)])
              : glued,
          ),
      },
    );
    expect(value.phase).not.toBe("complete");
    // Round 1 builds the leaves and fails the glue; round 2 fails it again and nothing moves.
    const rounds = events.filter(
      (e) => e.operation === "invent" && e.event === "round",
    );
    expect(rounds).toHaveLength(2);
    const glueRuns = runTest.mock.calls.filter(
      ([, command]) => command[0] === "glue-test",
    );
    // Each failing command gets one retry on unchanged files before the one glue verdict.
    expect(glueRuns).toHaveLength(2 * rounds.length);
    const reason = "Node 1's rebuild ran and its tests failed: glue broke";
    const row = {
      node_id: "1",
      attempts: 1,
      passed: false,
      glue: true,
      reason,
    };
    const glueRows = (value.dispatched ?? []).filter((d) => d.glue === true);
    expect(glueRows).toEqual([row, row]);
    // The split is no leaf to reopen: it was planned once and keeps its decision.
    expect(value.planned?.filter((p) => p.node_id === "1")).toHaveLength(1);
    expect(events.some((e) => e.event === "replanning")).toBe(false);
    expect(ledgers.get(WS)?.nodes["1"]?.decision?.kind).toBe("split");
    expect(value.limitations?.[0]).toMatch(/no progress/u);
    expect(value.limitations).toContain(
      `Node 1: build failed after 1 attempt(s): ${reason}`,
    );
  });
});

describe("inventInWorkspace planner estimate by model", () => {
  // The planner's mean over all models fits a budget of $1; its mean on opus does not.
  const history: InventionCostHistory = {
    planner: { usd: 4.6, runs: 8 },
    builder: { usd: 0, runs: 0 },
    planner_by_model: { opus: { usd: 4, runs: 2 } },
  };

  it("prices a preset planner's run at its model when the request has max_usd", async () => {
    const env = setup({
      history,
      config: {
        ...config(),
        planner: { preset: "claude", timeout_ms: 1000, attempts: 1 },
      },
    });
    const probe = env.context.probe as unknown as { plannerPreset: unknown };
    probe.plannerPreset = () => ["planner"];
    const result = await inventInWorkspace(env.context, input({ max_usd: 1 }));
    if (!result.ok) throw result.error;
    expect(env.runTest).not.toHaveBeenCalled();
    expect(result.value.planned).toEqual([]);
    expect(result.value.limitations?.[0]).toBe(
      "The next claude run would cost about $2.00, and the spend is $0.00 of the $1.00 budget, so IA stopped.",
    );
  });

  it("keeps the mean over all models for a planner command, which has no model", async () => {
    const run = await invent({ max_usd: 1 }, { history });
    expect(run.runTest).toHaveBeenCalled();
    expect(run.value.planned?.length).toBeGreaterThan(0);
  });
});
