import { describe, expect, it } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type {
  LensFinding,
  ReviewFinding,
} from "../../domain/invention/inventionReview.js";
import {
  REVIEW_LENSES,
  type ReviewerConfig,
} from "../../domain/invention/inventionReviewConfig.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { AgentContext } from "./InventionAgentRun.js";
import { reviewLeaf, type ReviewTarget } from "./InventionReviewPanel.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const OP = "test_operation";
const CONTRACT = "review-1.2-contract";
const INTERFACES = "review-1.2-interfaces";
const COVERAGE = "review-1.2-coverage";
const REFUTE = "refute-1.2";
const CONTRACT_PATH = `/briefs/${CONTRACT}.md`;
const LENSES = ["contract", "interfaces", "coverage"];
const COMMAND = ["reviewer", "--json"];

const node = (
  id: string,
  decision: InventionNode["decision"],
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: `G${id}`,
  knowledge: {
    what_it_is: "a line counter",
    what_it_does: "counts lines",
    sources: [{ basis: "observed", reference: "POSIX wc" }],
  },
  decision,
  build: null,
});
const leaf = (dependsOn: string[]): InventionNode["decision"] => ({
  kind: "buildable",
  interface: "count(text): number",
  approach: "split on line breaks",
  test_plan: "empty text gives 0",
  estimated_loc: 5,
  depends_on: dependsOn,
  files: ["src/count.ts"],
});
const NODES = [
  node("1", { kind: "split", glue: "join the parts" }),
  node("1.1", leaf([])),
  node("1.2", leaf(["1.1"])),
];
/** A root split over two leaves; every review here is of leaf 1.2. */
const LEDGER: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(NODES.map((n) => [n.node_id, n])),
};

/** What the fake reviewer does with one brief: the text it prints before it exits with 0, or how its run ends. */
type Reply = string | RunResult;

/** A reviewer process that ended by itself with this exit code and output. */
const ran = (exit_code: number, output_tail: string): RunResult =>
  ok({ exit_code, output_tail, timed_out: false, duration_ms: 1 });

const failure = (userMessage: string) =>
  err(new AnalysisInputError(OP, { userMessage }));

const EVIDENCE = "quoted lines";
const finding = (
  severity: ReviewFinding["severity"],
  summary: string,
  extra: Partial<ReviewFinding> = {},
): ReviewFinding => ({ severity, summary, evidence: EVIDENCE, ...extra });

/** A reviewer's answer as it prints it. */
const answer = (...findings: ReviewFinding[]): string =>
  JSON.stringify({ findings });

const through = (lens: string, found: ReviewFinding): LensFinding => ({
  ...found,
  lens,
});

const cost = (usd: number): InventionSpend => ({
  usd,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
});

const settings = (over: Partial<ReviewerConfig>): ReviewerConfig => ({
  lenses: ["contract", "interfaces", "coverage"],
  concurrency: 1,
  timeout_ms: 1000,
  completeness: true,
  ...over,
});
/** A reviewer with an explicit command. */
const byCommand = (over: Partial<ReviewerConfig> = {}): ReviewerConfig =>
  settings({ command: COMMAND, ...over });
/** A reviewer through the claude preset. */
const byPreset = (over: Partial<ReviewerConfig> = {}): ReviewerConfig =>
  settings({ preset: "claude", ...over });

const target = (over: Partial<ReviewTarget> = {}): ReviewTarget => ({
  workspace: WS,
  node_id: "1.2",
  files: ["src/count.ts"],
  testFiles: ["src/count.test.ts"],
  testCommand: ["node", "--test", "src/count.test.ts"],
  ...over,
});

/** The brief name in the last argv word of a reviewer run. */
const nameOf = (command: readonly string[]): string =>
  /\/briefs\/(.+)\.md$/u.exec(command.at(-1) ?? "")?.[1] ?? "";

/**
 * A fake workspace that holds LEDGER. Its store keeps the written briefs by name. Its probe
 * answers a run by the brief name in the last argv word: `replies[name]`, else a clean review;
 * a name in `costs` leaves that cost beside its brief. `flight` counts the runs in flight.
 * `scopes` lists, in order, the workspace and the operation of each ledger read and each
 * brief, and the workspace of each run.
 */
const setup = (
  replies: Readonly<Record<string, Reply>> = {},
  costs: Readonly<Record<string, InventionSpend>> = {},
) => {
  const briefs = new Map<string, string>();
  const costFiles = new Map<string, InventionSpend>();
  const runs: string[] = [];
  const commands: (readonly string[])[] = [];
  const limits: { timeoutMs: number; signal: AbortSignal | undefined }[] = [];
  const presets: unknown[][] = [];
  const calls = { read: 0 };
  const scopes: string[] = [];
  const flight = { now: 0, peak: 0 };
  const store = {
    read: async (ws: string, operation: string) => {
      calls.read += 1;
      scopes.push(`read ${ws} ${operation}`);
      return ok(LEDGER);
    },
    write: async () => ok(null),
    writeAgentBrief: async (
      ws: string,
      name: string,
      text: string,
      operation: string,
    ) => {
      scopes.push(`brief ${ws} ${operation}`);
      briefs.set(name, text);
      return ok(`/briefs/${name}.md`);
    },
    takeAgentAnswer: async () => ok(null),
    takeAgentCost: async (_ws: string, name: string) => {
      const taken = costFiles.get(name) ?? null;
      costFiles.delete(name);
      return ok(taken);
    },
  } as unknown as AgentContext["store"];
  const probe = {
    runTest: async (
      ws: string,
      command: readonly string[],
      timeoutMs: number,
      signal?: AbortSignal,
    ) => {
      const name = nameOf(command);
      scopes.push(`run ${ws}`);
      runs.push(name);
      commands.push(command);
      limits.push({ timeoutMs, signal });
      flight.now += 1;
      flight.peak = Math.max(flight.peak, flight.now);
      await new Promise((done) => setTimeout(done, 5));
      flight.now -= 1;
      const spent = costs[name];
      if (spent !== undefined) costFiles.set(name, spent);
      const reply = replies[name] ?? answer();
      return typeof reply === "string" ? ran(0, reply) : reply;
    },
    reviewerPreset: (preset: string, model: string, options: object) => {
      presets.push([preset, model, options]);
      return ["rea", "invention-reviewer", preset, model];
    },
  } as unknown as AgentContext["probe"];
  const context: AgentContext = { store, probe, queue: new WorkspaceQueue() };
  /** The brief written under a name; a missing one fails the test. */
  const brief = (name: string): string => {
    const text = briefs.get(name);
    if (text === undefined) throw new Error(`No brief is named ${name}.`);
    return text;
  };
  return {
    context,
    briefs,
    brief,
    runs,
    commands,
    limits,
    presets,
    calls,
    scopes,
    flight,
  };
};

/** The context with some store members replaced. */
const withStore = (context: AgentContext, over: object): AgentContext => ({
  ...context,
  store: { ...context.store, ...over } as unknown as AgentContext["store"],
});

/** The context with another probe in place of its own. */
const withProbe = (context: AgentContext, probe: object): AgentContext => ({
  ...context,
  probe: probe as unknown as AgentContext["probe"],
});

it("keeps paid spend when refutation stalls and leaves the blockers unconfirmed", async () => {
  const fake = setup(
    {
      "review-1.2-contract": answer(
        finding("blocker", "The contract is violated."),
      ),
      "refute-1.2": ran(1, "provider error"),
    },
    { "refute-1.2": cost(0.25) },
  );
  const fault = { class: "provider_error" } as const;
  const context = withStore(fake.context, {
    takeRunFault: async (_workspace: string, name: string) =>
      ok(name === "refute-1.2" && fake.runs.includes(name) ? fault : null),
  });
  const review = await reviewLeaf(
    context,
    byCommand({ lenses: ["contract"] }),
    target(),
  );
  expect(review).toMatchObject({ findings: [], spend: cost(0.25), fault });
  expect(review.notes[0]).toContain("provider_error");
});

describe("reviewLeaf lenses", () => {
  it("runs one reviewer per lens under its own brief name and tags the findings with the lens", async () => {
    const renamed = finding("major", "The exported name differs.");
    const untested = finding("minor", "A final newline has no test.", {
      file: "src/count.test.ts",
      line: 3,
    });
    const { context, runs, commands, brief } = setup({
      [CONTRACT]: answer(renamed),
      [COVERAGE]: answer(untested),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(runs).toEqual([CONTRACT, INTERFACES, COVERAGE]);
    expect(review).toEqual({
      lenses: LENSES,
      findings: [through("contract", renamed), through("coverage", untested)],
      notes: [],
    });
    expect(brief(CONTRACT).split("\n")[0]).toBe(
      "# Review node 1.2: T1.2 (contract lens)",
    );
    expect(brief(COVERAGE)).toContain("(coverage lens)");
    expect(brief(INTERFACES)).toContain(
      '- Implementation files: `src/count.ts`\n- Test files: `src/count.test.ts`\n- Test command (an argv list, as JSON): ["node","--test","src/count.test.ts"]',
    );
    expect(commands[0]).toEqual([...COMMAND, CONTRACT_PATH]);
  });

  it("runs the lenses one after another at concurrency 1 and together at 3", async () => {
    const alone = setup();
    await reviewLeaf(alone.context, byCommand(), target());
    expect(alone.runs).toEqual([CONTRACT, INTERFACES, COVERAGE]);
    expect(alone.flight.peak).toBe(1);
    const together = setup();
    const three = byCommand({ concurrency: 3 });
    await reviewLeaf(together.context, three, target());
    expect(together.runs).toHaveLength(3);
    expect(together.flight.peak).toBe(3);
  });

  it("never runs more lenses at once than the concurrency", async () => {
    const { context, runs, flight } = setup();
    const four = byCommand({ concurrency: 2, lenses: [...REVIEW_LENSES] });
    await reviewLeaf(context, four, target());
    expect(runs).toHaveLength(4);
    expect(runs).toContain("review-1.2-facts");
    expect(flight.peak).toBe(2);
  });

  it("runs no refutation when no lens claims a blocker", async () => {
    const { context, runs, briefs } = setup({
      [CONTRACT]: answer(finding("major", "A"), finding("minor", "B")),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(runs).toEqual([CONTRACT, INTERFACES, COVERAGE]);
    expect(briefs.has(REFUTE)).toBe(false);
    expect(review.notes).toEqual([]);
  });

  it("notes a lens whose answer is not valid and keeps the findings of the others", async () => {
    const renamed = finding("major", "The exported name differs.");
    const { context, runs } = setup({
      [CONTRACT]: answer(renamed),
      [INTERFACES]: "The code looks fine to me.",
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(runs).toHaveLength(3);
    expect(review).toEqual({
      lenses: ["contract", "coverage"],
      findings: [through("contract", renamed)],
      notes: [
        "Lens interfaces: the answer was not valid (The answer is not valid JSON.).",
      ],
    });
  });

  it("says on one line why a lens failed, answered badly or could not start", async () => {
    const { context, runs } = setup({
      [CONTRACT]: ran(2, "boom\n"),
      [INTERFACES]: '{"findings":"none"}',
      [COVERAGE]: failure("spawn reviewer ENOENT"),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(runs).toEqual([CONTRACT, INTERFACES, COVERAGE]);
    expect(review.lenses).toEqual([]);
    expect(review.findings).toEqual([]);
    expect(review.notes).toEqual([
      "Lens contract: The agent exited with 2. boom",
      expect.stringMatching(
        /^Lens interfaces: the answer was not valid \(findings: .+\)\.$/u,
      ),
      "Lens coverage: the reviewer could not start (spawn reviewer ENOENT).",
    ]);
  });

  it("gives each lens only the previous blockers it reported itself", async () => {
    const previous = [
      through("contract", finding("blocker", "count is not exported.")),
      through("coverage", finding("blocker", "The empty text has no test.")),
      through("contract", finding("major", "The exported name differs.")),
    ];
    const { context, brief } = setup();
    await reviewLeaf(context, byCommand(), target({ previous }));
    const heading = "## Blockers reported on the previous attempt";
    expect(brief(CONTRACT)).toContain(heading);
    expect(brief(CONTRACT)).toContain("1. [contract] count is not exported.");
    expect(brief(CONTRACT)).not.toContain("The empty text has no test.");
    // Only blockers are handed on: the heading says that these points blocked the build.
    expect(brief(CONTRACT)).not.toContain("The exported name differs.");
    expect(brief(COVERAGE)).toContain(
      "1. [coverage] The empty text has no test.",
    );
    expect(brief(COVERAGE)).not.toContain("count is not exported.");
    expect(brief(INTERFACES)).not.toContain(heading);
  });
});

/** The note of a refutation that gave no valid answer. */
const stands = (reason: string): string =>
  `The refutation did not run (${reason}); the claimed blockers stand.`;

describe("reviewLeaf refutation", () => {
  const unexported = finding("blocker", "count is not exported.", {
    file: "src/count.ts",
    line: 1,
  });
  const untested = finding("blocker", "The empty text has no test.");

  it("keeps an upheld blocker and makes a refuted one major", async () => {
    const upheld = finding("blocker", "Still no such test.", { claim: 2 });
    const { context, runs, brief } = setup({
      [CONTRACT]: answer(unexported),
      [COVERAGE]: answer(untested),
      [REFUTE]: answer(upheld),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(runs).toEqual([CONTRACT, INTERFACES, COVERAGE, REFUTE]);
    expect(review).toEqual({
      lenses: LENSES,
      findings: [
        through("coverage", untested),
        { ...through("contract", unexported), severity: "major" },
      ],
      notes: [],
    });
    expect(brief(REFUTE).split("\n")[0]).toBe(
      "# Refute the blockers claimed for node 1.2: T1.2",
    );
    expect(brief(REFUTE)).toContain(
      "## Claims\n\n1. [contract] count is not exported. (src/count.ts:1)\n   Evidence: quoted lines\n2. [coverage] The empty text has no test.\n   Evidence: quoted lines\n\n## Severity",
    );
  });

  it("makes every claimed blocker major when the refutation upholds none", async () => {
    const { context } = setup({
      [CONTRACT]: answer(unexported),
      [COVERAGE]: answer(untested),
      [REFUTE]: answer(),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(review.findings).toEqual([
      { ...through("contract", unexported), severity: "major" },
      { ...through("coverage", untested), severity: "major" },
    ]);
    expect(review.notes).toEqual([]);
  });

  it("orders the findings blockers, majors, minors and keeps the lens order within a severity", async () => {
    const slow = finding("minor", "Long lines are slow.");
    const units = finding("major", "Bytes are passed for lines.");
    const vague = finding("minor", "A test name is vague.");
    const { context } = setup({
      [CONTRACT]: answer(slow, unexported),
      [INTERFACES]: answer(units),
      [COVERAGE]: answer(untested, vague),
      [REFUTE]: answer(
        finding("blocker", "Stands.", { claim: 1 }),
        finding("blocker", "Stands too.", { claim: 2 }),
      ),
    });
    const review = await reviewLeaf(context, byCommand(), target());
    expect(review.findings).toEqual([
      through("contract", unexported),
      through("coverage", untested),
      through("interfaces", units),
      through("contract", slow),
      through("coverage", vague),
    ]);
  });

  it("lets the claimed blockers stand when the refutation fails, cannot start or answers badly", async () => {
    const cases: [Reply, string][] = [
      [ran(2, "boom\n"), "The agent exited with 2. boom"],
      [failure("spawn reviewer ENOENT"), "spawn reviewer ENOENT"],
      ["I refute them all.", "The answer is not valid JSON."],
    ];
    for (const [reply, reason] of cases) {
      const { context, runs } = setup({
        [CONTRACT]: answer(unexported),
        [REFUTE]: reply,
      });
      const review = await reviewLeaf(context, byCommand(), target());
      expect(runs.at(-1)).toBe(REFUTE);
      expect(review.lenses).toEqual(LENSES);
      expect(review.findings).toEqual([through("contract", unexported)]);
      expect(review.notes).toEqual([stands(reason)]);
    }
  });
});

/** The review of a panel that did not run. */
const notRun = (reason: string) => ({
  lenses: [],
  findings: [],
  notes: [`The review did not run: ${reason}`],
});

describe("reviewLeaf that cannot run", () => {
  it("says so and starts no run when the probe cannot expand the preset", async () => {
    const { context, runs, briefs } = setup();
    const bare = withProbe(context, { runTest: context.probe.runTest });
    const review = await reviewLeaf(bare, byPreset(), target());
    const refusal = "This probe cannot expand the reviewer preset claude.";
    expect(review).toEqual(notRun(refusal));
    expect(runs).toEqual([]);
    expect(briefs.size).toBe(0);
  });

  it("says so for a reviewer with neither a command nor a preset", async () => {
    const { context, runs } = setup();
    const review = await reviewLeaf(context, settings({}), target());
    const refusal =
      "The reviewer has no command; declare command or preset in .ia/config.json.";
    expect(review).toEqual(notRun(refusal));
    expect(runs).toEqual([]);
  });

  it("says so when the ledger cannot be read or the workspace has no invention", async () => {
    const { context, runs } = setup();
    const lost = withStore(context, {
      read: async () => failure("disk gone"),
    });
    const unread = await reviewLeaf(lost, byCommand(), target());
    expect(unread).toEqual(notRun("disk gone"));
    const blank = withStore(context, { read: async () => ok(null) });
    const unstarted = await reviewLeaf(blank, byCommand(), target());
    const refusal =
      "This workspace has no invention yet. Call start_invention first.";
    expect(unstarted).toEqual(notRun(refusal));
    expect(runs).toEqual([]);
  });

  it("says so and starts no run for a node the ledger does not hold", async () => {
    const { context, runs } = setup();
    const stray = target({ node_id: "1.2.1" });
    const review = await reviewLeaf(context, byCommand(), stray);
    expect(review).toEqual(notRun("Node 1.2.1 does not exist."));
    expect(runs).toEqual([]);
  });

  it("returns the note instead of throwing when the store rejects", async () => {
    const { context } = setup();
    const broken = withStore(context, {
      read: async () => {
        throw new Error("the store broke");
      },
    });
    const review = await reviewLeaf(broken, byCommand(), target());
    expect(review).toEqual(notRun("the store broke"));
  });

  it("runs nothing and notes nothing for a reviewer without lenses", async () => {
    const { context, runs } = setup();
    const off = byCommand({ lenses: [] });
    const review = await reviewLeaf(context, off, target());
    expect(review).toEqual({ lenses: [], findings: [], notes: [] });
    expect(runs).toEqual([]);
  });
});

describe("reviewLeaf runs", () => {
  it("sums the spend of the lens and refutation runs that reported one", async () => {
    const unexported = finding("blocker", "count is not exported.");
    const replies = {
      [CONTRACT]: answer(unexported),
      [INTERFACES]: ran(1, "broke"),
      [REFUTE]: answer(),
    };
    const costs = {
      [CONTRACT]: cost(0.5),
      [INTERFACES]: cost(0.125),
      [REFUTE]: cost(1),
    };
    const { context } = setup(replies, costs);
    const review = await reviewLeaf(context, byCommand(), target());
    // A failed run that reported a cost counts; the coverage run reported none.
    expect(review.spend).toEqual({
      usd: 1.625,
      runs: 3,
      input_tokens: 30,
      output_tokens: 15,
    });
    expect(review.notes).toEqual([
      "Lens interfaces: The agent exited with 1. broke",
    ]);
    expect(review.findings).toEqual([
      { ...through("contract", unexported), severity: "major" },
    ]);
  });

  it("leaves the spend out when no run reported one", async () => {
    const review = await reviewLeaf(setup().context, byCommand(), target());
    expect(review.lenses).toEqual(LENSES);
    expect("spend" in review).toBe(false);
  });

  it("runs an explicit command as no preset, so a failed run without a cost still started", async () => {
    const byHand = setup({ [CONTRACT]: ran(1, "refused") });
    const one = byCommand({ lenses: ["contract"] });
    const review = await reviewLeaf(byHand.context, one, target());
    expect(review.notes).toEqual([
      "Lens contract: The agent exited with 1. refused",
    ]);
    expect(byHand.commands).toEqual([[...COMMAND, CONTRACT_PATH]]);
    expect(byHand.presets).toEqual([]);
  });

  it("runs the command the probe expands the preset to, so a failed run without a cost could not start", async () => {
    const preset = setup({ [CONTRACT]: ran(1, "refused") });
    const one = byPreset({
      lenses: ["contract"],
      model: "sonnet",
      max_run_usd: 2,
    });
    const review = await reviewLeaf(preset.context, one, target());
    expect(review.notes).toEqual([
      "Lens contract: the reviewer could not start (refused).",
    ]);
    const expanded = ["rea", "invention-reviewer", "claude", "sonnet"];
    expect(preset.commands).toEqual([[...expanded, CONTRACT_PATH]]);
    expect(preset.presets).toEqual([
      ["claude", "sonnet", { answer: "review", maxRunUsd: 2 }],
    ]);
  });

  it("reads the ledger once and gives every run the reviewer's time limit and the signal", async () => {
    const { context, calls, limits } = setup({
      [CONTRACT]: answer(finding("blocker", "count is not exported.")),
    });
    const { signal } = new AbortController();
    const patient = byCommand({ timeout_ms: 5000 });
    await reviewLeaf(context, patient, target(), signal);
    expect(calls.read).toBe(1);
    expect(limits).toHaveLength(4);
    for (const limit of limits) {
      expect(limit.timeoutMs).toBe(5000);
      expect(limit.signal).toBe(signal);
    }
  });

  it("reads the ledger, writes every brief and starts every run in the leaf's workspace, under the dispatch operation", async () => {
    const { context, scopes } = setup({
      [CONTRACT]: answer(finding("blocker", "count is not exported.")),
    });
    const elsewhere = "/other/space";
    await reviewLeaf(context, byCommand(), target({ workspace: elsewhere }));
    // The one ledger read, then a brief and a run for each of the three lenses and for the refutation.
    const run = [`brief ${elsewhere} dispatch_invention`, `run ${elsewhere}`];
    expect(scopes).toEqual([
      `read ${elsewhere} dispatch_invention`,
      ...run,
      ...run,
      ...run,
      ...run,
    ]);
  });

  it("keeps a long reason on one line and cuts it, so a note stays under 500 characters", async () => {
    const { context } = setup();
    const message = `${"z".repeat(300)}\n${"z".repeat(300)}`;
    const full = withStore(context, {
      writeAgentBrief: async () => failure(message),
    });
    const one = byCommand({ lenses: ["contract"] });
    const review = await reviewLeaf(full, one, target());
    expect(review.notes).toEqual([
      `Lens contract: ${"z".repeat(300)} ${"z".repeat(128)}…`,
    ]);
  });
});
