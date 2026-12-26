import { describe, expect, it } from "vitest";
import { angleSection } from "../../domain/invention/inventionPlanCandidate.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { AgentAnswer, AgentContext } from "./InventionAgentRun.js";
import type { OpenNode, PlanSite } from "./InventionPlanNode.js";
import type { PanelPorts } from "./InventionPlanPanel.js";
import {
  askCandidates,
  askPanel,
  panelCost,
  panelEntry,
  stalledEntry,
  type PanelJob,
} from "./InventionPlanPanelRuns.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const COST: InventionSpend = {
  usd: 0.25,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
};
const THREE: InventionSpend = {
  usd: 0.75,
  runs: 3,
  input_tokens: 30,
  output_tokens: 15,
};
/** A claude preset planner with a small model for deep nodes; node 1.2 is deep enough for it. */
const SITE: PlanSite = {
  workspace: WS,
  planner: { preset: "claude", timeout_ms: 1000, attempts: 2 },
  command: ["planner"],
  model: "opus",
  small: { command: ["small-planner"], model: "haiku", depth: 1 },
};
/** An explicit planner command: no model, and no cost files. */
const EXPLICIT: PlanSite = {
  workspace: WS,
  planner: SITE.planner,
  command: SITE.command,
};

const answered: AgentAnswer = { answer: ok("an answer"), spend: COST };
const silent: AgentAnswer = { answer: err("The agent timed out.") };
const unstarted: AgentAnswer = {
  answer: err("The agent exited with 1."),
  notStarted: "exited with 1",
};

/** The planner of one test: how the run on the named brief ends. */
type Agent = (name: string) => RunResult;

const ran = (exit_code: number | null, output_tail = "", timed_out = false) =>
  ok({ exit_code, output_tail, timed_out, duration_ms: 1 }) as RunResult;

/**
 * A job of three candidates for node 1.2 in a fake workspace. The store keeps agent briefs by name
 * and no costs; the probe answers a run by the brief name in its last argv word, records its
 * arguments and counts the runs in flight.
 */
const setup = (
  over: Partial<PanelJob> = {},
  agent: Agent = () => ran(0, "tail"),
) => {
  const briefs = new Map<string, string>();
  const commands: (readonly string[])[] = [];
  const limits: { timeoutMs: number; signal: AbortSignal | undefined }[] = [];
  const flight = { now: 0, peak: 0 };
  const store = {
    writeAgentBrief: async (_ws: string, name: string, text: string) => {
      briefs.set(name, text);
      return ok(`/briefs/${name}.md`);
    },
    takeAgentCost: async () => ok(null),
  } as unknown as AgentContext["store"];
  const probe = {
    runTest: async (
      _ws: string,
      command: readonly string[],
      timeoutMs: number,
      signal?: AbortSignal,
    ) => {
      commands.push(command);
      limits.push({ timeoutMs, signal });
      flight.now += 1;
      flight.peak = Math.max(flight.peak, flight.now);
      await new Promise((done) => setTimeout(done, 1));
      flight.now -= 1;
      return agent(/([^/]+)\.md$/u.exec(command.at(-1) ?? "")?.[1] ?? "");
    },
  } as unknown as AgentContext["probe"];
  const job: PanelJob = {
    ports: {} as PanelPorts,
    size: 3,
    context: { store, probe, queue: new WorkspaceQueue() },
    site: SITE,
    open: { nodeId: "1.2" } as OpenNode,
    signal: undefined,
    runs: [],
    ...over,
  };
  return { job, briefs, commands, limits, flight };
};

describe("askPanel", () => {
  it("runs the site's normal command on the named brief and keeps the run", async () => {
    const { signal } = new AbortController();
    const { job, briefs, commands, limits } = setup({ signal });
    const run = await askPanel(job, "judge-1.2", "BRIEF");
    expect(run).toStrictEqual({ answer: ok("tail") });
    expect([...briefs]).toEqual([["judge-1.2", "BRIEF"]]);
    // The small model's command is never used, however deep the node is.
    expect(commands).toEqual([["planner", "/briefs/judge-1.2.md"]]);
    expect(limits).toHaveLength(1);
    expect(limits[0]?.timeoutMs).toBe(1000);
    expect(limits[0]?.signal).toBe(signal);
    expect(job.runs).toEqual([run]);
  });

  it("calls a preset run that exits non-zero without a cost not started, and an explicit command's run a failure", async () => {
    const agent: Agent = () => ran(1, "not logged in");
    const preset = setup({}, agent);
    const stalled = await askPanel(preset.job, "panel-1.2-1", "BRIEF");
    expect(stalled.notStarted).toBe("not logged in");
    const explicit = setup({ site: EXPLICIT }, agent);
    const failed = await askPanel(explicit.job, "panel-1.2-1", "BRIEF");
    expect(failed).toStrictEqual({
      answer: err("The agent exited with 1.\nnot logged in"),
    });
    expect(explicit.job.runs).toEqual([failed]);
  });
});

describe("askCandidates", () => {
  it("asks each seat in order, with its angle after the base brief", async () => {
    const agent: Agent = (name) => ran(0, `answer of ${name}`);
    const { job, briefs } = setup({}, agent);
    const runs = await askCandidates(job, "BASE");
    const names = [1, 2, 3].map((n) => `panel-1.2-${n}`);
    const answers = names.map((name) => ok(`answer of ${name}`));
    expect(runs.map((run) => run.answer)).toEqual(answers);
    expect([...briefs.keys()]).toEqual(names);
    const texts = [0, 1, 2].map((k) => `BASE\n\n${angleSection(k)}`);
    expect([...briefs.values()]).toEqual(texts);
    expect(new Set(texts).size).toBe(3);
    expect(job.runs).toEqual(runs);
  });

  it("keeps one run in flight unless the planner's concurrency allows more", async () => {
    const one = setup();
    await askCandidates(one.job, "BASE");
    expect(one.flight.peak).toBe(1);
    const planner = { ...SITE.planner, concurrency: 2 };
    const two = setup({ site: { ...SITE, planner } });
    await askCandidates(two.job, "BASE");
    expect(two.flight.peak).toBe(2);
    expect(two.job.runs).toHaveLength(3);
  });

  it("starts no candidate after one that could not start", async () => {
    const agent: Agent = (name) =>
      name === "panel-1.2-2" ? ran(1, "not logged in") : ran(0, "tail");
    const { job, briefs } = setup({}, agent);
    const runs = await askCandidates(job, "BASE");
    expect(runs.map((run) => run.notStarted)).toEqual([
      undefined,
      "not logged in",
    ]);
    expect([...briefs.keys()]).toEqual(["panel-1.2-1", "panel-1.2-2"]);
  });
});

describe("panelCost", () => {
  it("is empty for runs that reported no spend under an explicit command", () => {
    const { job } = setup({ site: EXPLICIT, runs: [silent] });
    expect(panelCost(job)).toStrictEqual({});
  });

  it("sums the reported spends and counts an attempt of the model for each run that started", () => {
    const { job } = setup({ runs: [answered, silent, unstarted] });
    expect(panelCost(job)).toStrictEqual({
      spend: COST,
      spend_by_model: { opus: { ...COST, runs: 2 } },
    });
  });

  it("adds the runs to the cost a planned entry already has, model by model", () => {
    const from = { spend: COST, spend_by_model: { haiku: COST, opus: COST } };
    const { job } = setup({ runs: [answered, answered] });
    expect(panelCost(job, from)).toStrictEqual({
      spend: THREE,
      spend_by_model: { haiku: COST, opus: THREE },
    });
    expect(panelCost(setup().job, from)).toStrictEqual(from);
  });
});

describe("panelEntry", () => {
  it("is undecided unless the caller says otherwise, with the node, the model and the cost", () => {
    const { job } = setup({ runs: [answered] });
    expect(panelEntry(job, 2, { reason: "refused" })).toStrictEqual({
      node_id: "1.2",
      attempts: 2,
      decided: null,
      reason: "refused",
      model: "opus",
      spend: COST,
      spend_by_model: { opus: COST },
    });
  });

  it("carries the caller's decision and names no model for an explicit command", () => {
    const { job } = setup({ site: EXPLICIT });
    expect(panelEntry(job, 1, { decided: "split" })).toStrictEqual({
      node_id: "1.2",
      attempts: 1,
      decided: "split",
    });
  });

  it("marks a node whose planner could not start", () => {
    const { job } = setup();
    expect(stalledEntry(job, 0, "not logged in")).toStrictEqual({
      node_id: "1.2",
      attempts: 0,
      decided: null,
      reason: "The planner could not start: not logged in",
      not_started: true,
      model: "opus",
    });
  });
});
