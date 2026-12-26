import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { PlanAnswer } from "../../domain/invention/inventionPlanAnswer.js";
import { angleSection } from "../../domain/invention/inventionPlanCandidate.js";
import type { PlanPanel } from "../../domain/invention/inventionPlanPanel.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { AgentContext } from "./InventionAgentRun.js";
import type { OpenNode, PlannedNode, PlanSite } from "./InventionPlanNode.js";
import { panelPlanner, type PanelPorts } from "./InventionPlanPanel.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
const PANEL: PlanPanel = { size: 3, depth: 1 };
const SITE: PlanSite = {
  workspace: WS,
  planner: { preset: "claude", timeout_ms: 1000, attempts: 2, concurrency: 1 },
  command: ["planner"],
  model: "opus",
};
const COST: InventionSpend = {
  usd: 0.25,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
};
/** The spend of `n` runs that each left COST. */
const paid = (n: number): InventionSpend => ({
  usd: 0.25 * n,
  runs: n,
  input_tokens: 10 * n,
  output_tokens: 5 * n,
});
/** The record of `n` runs that started and left no cost. */
const unpaid = (n: number): InventionSpend => ({
  usd: 0,
  runs: n,
  input_tokens: 0,
  output_tokens: 0,
});
/** What the fake single planner returns. */
const SINGLE: PlannedNode = {
  node_id: "1",
  attempts: 1,
  decided: "split",
  model: "opus",
  spend: COST,
  spend_by_model: { opus: COST },
};

const knowledge = {
  what_it_is: "x",
  what_it_does: "y",
  sources: [{ basis: "inferred", reference: "r" }],
};
const unit = (file: string) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
  files: [file],
});
/** A planner answer IA takes for a node without knowledge; the file tells the answers apart. */
const valid = (file: string): string =>
  JSON.stringify({ knowledge, decision: unit(file) });
/** An answer IA refuses for a node without knowledge: it brings none. */
const BARE = JSON.stringify({ decision: unit("src/bare.ts") });
const NO_KNOWLEDGE = "knowledge is required: this node has none recorded yet.";
const LEAF = "buildable, 5 lines, 1 file(s)";
const ANGLES = ["simplest", "riskiest", "testable"];

/** The planner of one test: how the run on the named brief ends; `call` counts the briefs of that name. */
type Agent = (name: string, call: number) => RunResult;

const ran = (exit_code: number | null, output_tail = "", timed_out = false) =>
  ok({ exit_code, output_tail, timed_out, duration_ms: 1 }) as RunResult;

/** Every candidate and the judge give a valid answer that names a file after its brief. */
const agree: Agent = (name) => ran(0, valid(`src/${name}.ts`));

/**
 * Fake ports: `planNode` returns SINGLE and records its nodes and signals, `briefOf` returns BASE,
 * and `apply` records the answers and where they go (workspace and node) and returns the next of
 * `refusals` (null once they run out).
 */
const fakePorts = (refusals: readonly (string | null)[] = []) => {
  const queue = [...refusals];
  const singles: OpenNode[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const applied: PlanAnswer[] = [];
  const places: (readonly [string, string])[] = [];
  const ports: PanelPorts = {
    planNode: async (_context, _site, open, signal) => {
      singles.push(open);
      signals.push(signal);
      return SINGLE;
    },
    briefOf: async () => "BASE",
    apply: async (_context, workspace, nodeId, answer) => {
      places.push([workspace, nodeId]);
      applied.push(answer);
      return queue.shift() ?? null;
    },
  };
  return { ports, singles, signals, applied, places };
};

interface Options {
  readonly agent?: Agent;
  /** A run that exits with zero leaves COST beside its brief, as the claude preset does. */
  readonly paid?: boolean;
  readonly refusals?: readonly (string | null)[];
}

/**
 * A fake workspace with a started invention (node 1, nothing known). The store keeps agent briefs
 * by name, the probe answers a run by the brief name in its last argv word, records the signal of
 * each run and counts the runs in flight, and the ports are fakes.
 */
const setup = async (options: Options = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const briefs = new Map<string, string[]>();
  const owed = new Set<string>();
  const aborts: (AbortSignal | undefined)[] = [];
  const flight = { now: 0, peak: 0 };
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    writeAgentBrief: async (_ws: string, name: string, text: string) => {
      briefs.set(name, [...(briefs.get(name) ?? []), text]);
      return ok(`/briefs/${name}.md`);
    },
    takeAgentAnswer: async () => ok(null),
    takeAgentCost: async (_ws: string, name: string) =>
      ok(owed.delete(name) ? COST : null),
  } as unknown as AgentContext["store"];
  const probe = {
    runTest: async (
      _ws: string,
      command: readonly string[],
      _timeoutMs: number,
      signal?: AbortSignal,
    ) => {
      aborts.push(signal);
      const name = /([^/]+)\.md$/u.exec(command.at(-1) ?? "")?.[1] ?? "";
      flight.now += 1;
      flight.peak = Math.max(flight.peak, flight.now);
      await new Promise((done) => setTimeout(done, 1));
      flight.now -= 1;
      const agent = options.agent ?? agree;
      const result = agent(name, briefs.get(name)?.length ?? 0);
      const answered = result.ok && result.value.exit_code === 0;
      if (options.paid === true && answered) owed.add(name);
      return result;
    },
  } as unknown as AgentContext["probe"];
  const context: AgentContext = { store, probe, queue: new WorkspaceQueue() };
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  const ledger = ledgers.get(WS);
  if (ledger === undefined) throw new Error("The invention did not start.");
  const open: OpenNode = { ledger, nodeId: "1" };
  const fakes = fakePorts(options.refusals);
  return { context, open, briefs, aborts, flight, ...fakes };
};

type Made = Awaited<ReturnType<typeof setup>>;

/** Plan node 1 of the fake workspace with the panel of three. */
const plan = (
  made: Made,
  site: PlanSite = SITE,
  signal?: AbortSignal,
): Promise<PlannedNode> =>
  panelPlanner(PANEL, made.ports)(made.context, site, made.open, signal);

it("stops after a faulted candidate without falling back or applying a decision", async () => {
  const made = await setup({ agent: () => ran(1, "provider error") });
  const fault = {
    class: "provider_limit",
    retry_at: "2100-01-01T00:00:00Z",
  } as const;
  let supplied = false;
  const context = {
    ...made.context,
    store: {
      ...made.context.store,
      takeRunFault: async () => {
        if (made.aborts.length === 0 || supplied) return ok(null);
        supplied = true;
        return ok(fault);
      },
      takeAgentCost: async () => ok(made.aborts.length === 0 ? null : COST),
    },
  };
  const result = await plan({ ...made, context });
  expect(result).toMatchObject({
    attempts: 0,
    decided: null,
    stalled: fault,
    spend: COST,
  });
  expect([...made.briefs.keys()]).toEqual(["panel-1-1"]);
  expect(made.singles).toEqual([]);
  expect(made.applied).toEqual([]);
});

describe("panelPlanner without a panel run", () => {
  it("returns planNode itself for no panel and for a size of 1", () => {
    const { ports } = fakePorts();
    expect(panelPlanner(undefined, ports)).toBe(ports.planNode);
    expect(panelPlanner({ size: 1, depth: 1 }, ports)).toBe(ports.planNode);
  });

  it("hands a node below the panel depth to planNode, with the caller's signal", async () => {
    const made = await setup();
    const deep: OpenNode = { ...made.open, nodeId: "1.1.1" };
    const { signal } = new AbortController();
    const planner = panelPlanner(PANEL, made.ports);
    expect(await planner(made.context, SITE, deep, signal)).toBe(SINGLE);
    expect(made.singles).toEqual([deep]);
    expect(made.signals).toHaveLength(1);
    expect(made.signals[0]).toBe(signal);
    expect(made.briefs.size).toBe(0);
  });

  it("hands every node to planNode when the store cannot write agent briefs", async () => {
    const made = await setup();
    const { read, write } = made.context.store;
    const store = { read, write } as unknown as AgentContext["store"];
    const context: AgentContext = { ...made.context, store };
    const planner = panelPlanner(PANEL, made.ports);
    expect(await planner(context, SITE, made.open)).toBe(SINGLE);
    expect(made.singles).toEqual([made.open]);
    expect(made.flight.peak).toBe(0);
  });
});

describe("panelPlanner candidates", () => {
  it("gives three candidates three different angle sections after the base brief", async () => {
    const made = await setup();
    await plan(made);
    const texts = [1, 2, 3].map((n) => made.briefs.get(`panel-1-${n}`)?.[0]);
    expect(texts).toEqual([0, 1, 2].map((k) => `BASE\n\n${angleSection(k)}`));
    expect(new Set(texts).size).toBe(3);
  });

  it("applies the only valid candidate without asking a judge", async () => {
    const agent: Agent = (name) => {
      if (name === "panel-1-1") return ran(0, "I could not decide.");
      if (name === "panel-1-3") return ran(null, "", true);
      return ran(0, valid(`src/${name}.ts`));
    };
    const made = await setup({ agent });
    expect(await plan(made)).toEqual({
      node_id: "1",
      attempts: 1,
      decided: "buildable",
      model: "opus",
      spend_by_model: { opus: unpaid(3) },
      panel: {
        candidates: 3,
        valid: 1,
        chosen: "only_valid",
        summaries: [
          "simplest: refused: The answer is not valid JSON.",
          `riskiest: ${LEAF}`,
          "testable: refused: The agent timed out.",
        ],
      },
    });
    expect(made.briefs.has("judge-1")).toBe(false);
    expect(made.applied).toMatchObject([
      { decision: { files: ["src/panel-1-2.ts"] } },
    ]);
    expect(made.singles).toEqual([]);
  });

  it("runs the single planner when no candidate is valid, and adds the candidates' spend to its entry", async () => {
    const made = await setup({ agent: () => ran(0, BARE), paid: true });
    expect(await plan(made)).toEqual({
      ...SINGLE,
      spend: paid(4),
      spend_by_model: { opus: paid(4) },
      panel: {
        candidates: 3,
        valid: 0,
        chosen: "single",
        summaries: ANGLES.map((angle) => `${angle}: refused: ${NO_KNOWLEDGE}`),
      },
    });
    expect(made.singles).toEqual([made.open]);
    expect(made.applied).toEqual([]);
  });

  it("runs the single planner when the apply path refuses the only valid candidate", async () => {
    const agent: Agent = (name) =>
      ran(0, name === "panel-1-1" ? valid("src/a.ts") : BARE);
    const made = await setup({ agent, refusals: ["decision refused: stale"] });
    const result = await plan(made);
    expect(made.applied).toHaveLength(1);
    expect(made.singles).toEqual([made.open]);
    expect(result).toMatchObject({ attempts: 1, decided: "split" });
    expect(result.panel).toMatchObject({ valid: 0, chosen: "single" });
    expect(result.panel?.summaries[0]).toBe(
      "simplest: refused: decision refused: stale",
    );
  });
});

describe("panelPlanner judge", () => {
  it("shows the judge every valid candidate and applies its answer", async () => {
    const made = await setup();
    const result = await plan(made);
    const brief = made.briefs.get("judge-1")?.[0] ?? "";
    const opening = "BASE\n\n## Candidate decisions\n\n3 planners";
    expect(brief.startsWith(opening)).toBe(true);
    for (const n of [1, 2, 3]) expect(brief).toContain(`src/panel-1-${n}.ts`);
    expect(brief).toContain("### Candidate 3 (testable)");
    expect(made.applied).toMatchObject([
      { decision: { files: ["src/judge-1.ts"] } },
    ]);
    expect(made.places).toEqual([[WS, "1"]]);
    expect(result).toEqual({
      node_id: "1",
      attempts: 1,
      decided: "buildable",
      model: "opus",
      spend_by_model: { opus: unpaid(4) },
      panel: {
        candidates: 3,
        valid: 3,
        chosen: "judge",
        summaries: ANGLES.map((angle) => `${angle}: ${LEAF}`),
      },
    });
    expect(made.singles).toEqual([]);
  });

  it("shows the judge only the candidates that hold", async () => {
    const agent: Agent = (name, call) =>
      name === "panel-1-2" ? ran(0, BARE) : agree(name, call);
    const made = await setup({ agent });
    const result = await plan(made);
    const brief = made.briefs.get("judge-1")?.[0] ?? "";
    expect(brief).toContain("2 planners");
    expect(brief).toContain("### Candidate 1 (simplest)");
    expect(brief).toContain("### Candidate 2 (testable)");
    expect(brief).not.toContain("### Candidate 3");
    expect(brief).not.toContain("src/bare.ts");
    expect(made.applied).toMatchObject([
      { decision: { files: ["src/judge-1.ts"] } },
    ]);
    expect(result.panel).toEqual({
      candidates: 3,
      valid: 2,
      chosen: "judge",
      summaries: [
        `simplest: ${LEAF}`,
        `riskiest: refused: ${NO_KNOWLEDGE}`,
        `testable: ${LEAF}`,
      ],
    });
  });

  it("appends a refusal to the judge's brief as an attempt note and asks again", async () => {
    const made = await setup({ refusals: ["decision refused: no"] });
    const result = await plan(made);
    const [first = "", second, ...more] = made.briefs.get("judge-1") ?? [];
    expect(first).not.toBe("");
    expect(second).toBe(
      `${first}\n\n## Attempt 1 refused\ndecision refused: no`,
    );
    expect(more).toEqual([]);
    expect(made.applied).toHaveLength(2);
    expect(result).toMatchObject({
      attempts: 2,
      decided: "buildable",
      panel: { valid: 3, chosen: "judge" },
    });
  });

  it("asks the judge again after an answer that is no planner answer, and does not apply it", async () => {
    const agent: Agent = (name, call) =>
      name === "judge-1" && call === 1
        ? ran(0, "Candidate 2 is best.")
        : agree(name, call);
    const made = await setup({ agent });
    const result = await plan(made);
    const note = "## Attempt 1 refused\nThe answer is not valid JSON.";
    expect(made.briefs.get("judge-1")?.[1]?.endsWith(note)).toBe(true);
    expect(made.applied).toHaveLength(1);
    expect(result).toMatchObject({ attempts: 2, panel: { chosen: "judge" } });
  });

  it("applies the first valid candidate when every judge attempt is refused", async () => {
    const made = await setup({ refusals: ["no 1", "no 2"] });
    const result = await plan(made);
    expect(made.briefs.get("judge-1")).toHaveLength(2);
    expect(made.applied).toMatchObject([
      { decision: { files: ["src/judge-1.ts"] } },
      { decision: { files: ["src/judge-1.ts"] } },
      { decision: { files: ["src/panel-1-1.ts"] } },
    ]);
    expect(result).toMatchObject({
      attempts: 2,
      decided: "buildable",
      panel: { valid: 3, chosen: "first_valid" },
    });
    expect("reason" in result).toBe(false);
  });

  it("leaves the node undecided with the last reason when the first valid candidate is refused too", async () => {
    const made = await setup({ refusals: ["no 1", "no 2", "no 3"] });
    const result = await plan(made);
    expect(result).toMatchObject({
      attempts: 2,
      decided: null,
      reason: "no 3",
      panel: { candidates: 3, valid: 2, chosen: "first_valid" },
    });
    expect(result.panel?.summaries[0]).toBe("simplest: refused: no 3");
    expect(made.singles).toEqual([]);
  });
});

describe("panelPlanner runs that cannot start", () => {
  it("stops at a candidate that cannot start and applies nothing", async () => {
    const agent: Agent = (name, call) =>
      name === "panel-1-2"
        ? ran(1, "claude is not logged in\n")
        : agree(name, call);
    const made = await setup({ agent, paid: true });
    expect(await plan(made)).toEqual({
      node_id: "1",
      attempts: 0,
      decided: null,
      reason: "The planner could not start: claude is not logged in",
      not_started: true,
      model: "opus",
      spend: paid(1),
      spend_by_model: { opus: paid(1) },
    });
    expect([...made.briefs.keys()]).toEqual(["panel-1-1", "panel-1-2"]);
    expect(made.applied).toEqual([]);
    expect(made.singles).toEqual([]);
  });

  it("ends as not started when the judge cannot start", async () => {
    const missing = new AnalysisInputError("plan_invention", {
      userMessage: "spawn planner ENOENT",
    });
    const agent: Agent = (name, call) =>
      name === "judge-1" ? err(missing) : agree(name, call);
    const made = await setup({ agent });
    const result = await plan(made);
    expect(result).toEqual({
      node_id: "1",
      attempts: 0,
      decided: null,
      reason: "The planner could not start: spawn planner ENOENT",
      not_started: true,
      model: "opus",
      spend_by_model: { opus: unpaid(3) },
    });
    expect(made.applied).toEqual([]);
    expect(made.singles).toEqual([]);
  });
});

describe("panelPlanner spend, concurrency and signal", () => {
  it("sums the spend of every candidate and judge run, in total and for the model", async () => {
    const made = await setup({ paid: true, refusals: ["no"] });
    const result = await plan(made);
    expect(result).toMatchObject({ attempts: 2, model: "opus" });
    expect(result.spend).toEqual(paid(5));
    expect(result.spend_by_model).toEqual({ opus: paid(5) });
  });

  it("reports no model and no spend for an explicit planner command", async () => {
    const explicit: PlanSite = {
      workspace: WS,
      planner: SITE.planner,
      command: SITE.command,
    };
    const made = await setup();
    const result = await plan(made, explicit);
    expect(Object.keys(result).toSorted()).toEqual([
      "attempts",
      "decided",
      "node_id",
      "panel",
    ]);
    expect(result.panel?.chosen).toBe("judge");
  });

  it("never has two runs in flight with a concurrency of 1", async () => {
    const made = await setup();
    await plan(made);
    expect(made.flight.peak).toBe(1);
  });

  it("asks the candidates together up to the planner's concurrency", async () => {
    const made = await setup();
    const planner = { ...SITE.planner, concurrency: 3 };
    await plan(made, { ...SITE, planner });
    expect(made.flight.peak).toBe(3);
  });

  it("passes the caller's signal to every run and to the single planner", async () => {
    const { signal } = new AbortController();
    const same = (seen: AbortSignal | undefined) => seen === signal;
    const judged = await setup();
    await plan(judged, SITE, signal);
    // Three candidates and the judge.
    expect(judged.aborts.map(same)).toEqual([true, true, true, true]);
    const refused = await setup({ agent: () => ran(0, BARE) });
    await plan(refused, SITE, signal);
    expect(refused.aborts.map(same)).toEqual([true, true, true]);
    expect(refused.signals.map(same)).toEqual([true]);
  });
});

describe("panelPlanner failures", () => {
  it("returns the reason of a ledger that cannot be read once the candidates answered", async () => {
    const made = await setup({ paid: true });
    const gone = new AnalysisInputError("read", { userMessage: "disk gone" });
    const store = {
      ...made.context.store,
      read: async () => err(gone),
    } as unknown as AgentContext["store"];
    const planner = panelPlanner(PANEL, made.ports);
    const result = await planner({ ...made.context, store }, SITE, made.open);
    expect(result).toEqual({
      node_id: "1",
      attempts: 0,
      decided: null,
      reason: "disk gone",
      model: "opus",
      spend: paid(3),
      spend_by_model: { opus: paid(3) },
    });
    expect(made.applied).toEqual([]);
    expect(made.singles).toEqual([]);
  });

  it("turns a port that rejects into an undecided node that keeps the spend", async () => {
    const made = await setup({ paid: true });
    const ports: PanelPorts = {
      ...made.ports,
      apply: () => Promise.reject(new Error("the store broke")),
    };
    const planner = panelPlanner(PANEL, ports);
    expect(await planner(made.context, SITE, made.open)).toEqual({
      node_id: "1",
      attempts: 1,
      decided: null,
      reason: "The planner panel failed: the store broke",
      model: "opus",
      spend: paid(4),
      spend_by_model: { opus: paid(4) },
    });
  });
});
