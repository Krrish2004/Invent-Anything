import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { DEFAULT_PLANNER_MODEL } from "../../domain/invention/inventionModels.js";
import type { ReviewerConfig } from "../../domain/invention/inventionReviewConfig.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { AgentContext } from "./InventionAgentRun.js";
import { completenessReport } from "./InventionCompletenessCritic.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const OP = "test_operation";
const COMPLETE = { workspace: WS, complete: true };
const EMPTY = { fields: {}, limitations: [] };
const DID_NOT_RUN = "The completeness critic did not run: ";
const GOAL = "A pool allocator. No malloc.";
const SPEND: InventionSpend = {
  usd: 0.25,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
};
const REVIEWER: ReviewerConfig = {
  preset: "claude",
  lenses: ["contract"],
  concurrency: 1,
  timeout_ms: 5000,
  completeness: true,
};

const knowledge = {
  what_it_is: "a C library",
  what_it_does: "hands out blocks",
  sources: [{ basis: "observed" as const, reference: "ISO C11" }],
};
const node = (
  id: string,
  goal: string,
  decision: InventionNode["decision"],
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal,
  knowledge,
  decision,
  build: null,
});
/** A root split over a planned leaf and a fact; the root's goal is `goal`. */
const ledgerOf = (goal: string): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "clib",
  revision: 3,
  nodes: {
    "1": node("1", goal, { kind: "split", glue: "g", integration: "none" }),
    "1.1": node("1.1", "the pool", {
      kind: "buildable",
      interface: "pool_take(pool): void *",
      approach: "a free list",
      test_plan: "take every block once",
      estimated_loc: 5,
      depends_on: [],
      files: ["src/pool.c"],
    }),
    "1.2": node("1.2", "a fact", {
      kind: "atomic_fact",
      statement: "C11 has stdint.h",
      sources: knowledge.sources,
    }),
  },
});

/** What lies beside the critic's brief in the fake workspace: answer and cost files by brief name. */
interface Files {
  readonly answers: Map<string, string>;
  readonly costs: Map<string, InventionSpend>;
}

/** The critic of one test: what it leaves beside its brief and how its run ends. */
type Agent = (files: Files) => RunResult;

const ran = (
  exit_code: number | null,
  output_tail = "",
  timed_out = false,
): RunResult => ok({ exit_code, output_tail, timed_out, duration_ms: 1 });

const failure = (userMessage: string) =>
  err(new AnalysisInputError(OP, { userMessage }));

const covered = (id: number, nodes = ["1.1"]) => ({
  id,
  covered: true,
  nodes,
  tests: ["tests/test_pool.c"],
});
const FULL = { requirements: [covered(1), covered(2)] };
const NOTE = "No test fails when malloc is called.";
const GAP = {
  requirements: [
    covered(1),
    { id: 2, covered: false, nodes: [], tests: [], note: NOTE },
  ],
};

/** A critic that writes its answer file, and its cost file when given a cost. */
const answering =
  (answer: object, cost?: InventionSpend): Agent =>
  ({ answers, costs }) => {
    answers.set("critic", JSON.stringify(answer));
    if (cost !== undefined) costs.set("critic", cost);
    return ran(0, "done");
  };

/**
 * A fake workspace: the store holds the ledger of `goal`, the `config` and the files beside the
 * briefs; the probe calls `agent` in place of a process. `runs` lists the commands run, `presets`
 * the preset expansions asked for.
 */
const setup = (
  agent: Agent,
  config: object = { reviewer: REVIEWER },
  goal = GOAL,
) => {
  const files: Files = {
    answers: new Map<string, string>(),
    costs: new Map<string, InventionSpend>(),
  };
  const briefs = new Map<string, string>();
  const runs: { command: readonly string[]; timeoutMs: number }[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const presets: unknown[][] = [];
  const store = {
    read: async () => ok(ledgerOf(goal)),
    readConfig: async () => ok(config),
    writeAgentBrief: async (_ws: string, name: string, text: string) => {
      briefs.set(name, text);
      return ok(`/briefs/${name}.md`);
    },
    takeAgentAnswer: async (_ws: string, name: string) => {
      const text = files.answers.get(name) ?? null;
      files.answers.delete(name);
      return ok(text);
    },
    takeAgentCost: async (_ws: string, name: string) => {
      const cost = files.costs.get(name) ?? null;
      files.costs.delete(name);
      return ok(cost);
    },
  } as unknown as AgentContext["store"];
  const probe = {
    runTest: async (
      _ws: string,
      command: readonly string[],
      timeoutMs: number,
      signal?: AbortSignal,
    ) => {
      runs.push({ command, timeoutMs });
      signals.push(signal);
      return agent(files);
    },
    reviewerPreset: (preset: string, model: string, options: object) => {
      presets.push([preset, model, options]);
      return ["reviewer", preset];
    },
  } as unknown as AgentContext["probe"];
  const context: AgentContext = { store, probe, queue: new WorkspaceQueue() };
  return { context, briefs, runs, signals, presets };
};

/** The context with some store members replaced. */
const withStore = (context: AgentContext, over: object): AgentContext => ({
  ...context,
  store: { ...context.store, ...over } as unknown as AgentContext["store"],
});

it("keeps the critic's provider fault and paid spend without reporting a coverage verdict", async () => {
  const fake = setup(({ costs, answers }) => {
    costs.set("critic", SPEND);
    answers.set("critic", JSON.stringify(FULL));
    return ran(1, "provider error");
  });
  const fault = {
    class: "provider_error",
    detail: "The provider is overloaded.",
  } as const;
  const context = withStore(fake.context, {
    takeRunFault: async () => ok(fake.runs.length === 0 ? null : fault),
  });
  const result = await completenessReport(context, COMPLETE, OP);
  expect(result).toMatchObject({ fields: {}, spend: SPEND, fault });
  expect(result.limitations[0]).toContain(fault.detail);
  expect(fake.briefs.has("critic-map")).toBe(false);
});

describe("completenessReport without a critic run", () => {
  it("is empty and starts no run when the invention is not complete", async () => {
    const { context, briefs, runs } = setup(answering(GAP));
    const scope = { workspace: WS, complete: false };
    expect(await completenessReport(context, scope, OP)).toEqual(EMPTY);
    expect(runs).toEqual([]);
    expect(briefs.size).toBe(0);
  });

  it("is empty and starts no run when the workspace has no reviewer block", async () => {
    const config = { test_runner: { command: ["make", "test"] } };
    const { context, runs } = setup(answering(GAP), config);
    expect(await completenessReport(context, COMPLETE, OP)).toEqual(EMPTY);
    expect(runs).toEqual([]);
  });

  it("is empty and starts no run when the reviewer switches completeness off", async () => {
    const config = { reviewer: { ...REVIEWER, completeness: false } };
    const { context, runs } = setup(answering(GAP), config);
    expect(await completenessReport(context, COMPLETE, OP)).toEqual(EMPTY);
    expect(runs).toEqual([]);
  });

  it("is empty and starts no run when the config or the ledger cannot be read", async () => {
    const { context, runs } = setup(answering(GAP));
    const broken = async () => failure("not valid");
    const stores = [
      { readConfig: broken },
      { readConfig: undefined },
      { read: broken },
      { read: async () => ok(null) },
    ];
    for (const over of stores) {
      const report = await completenessReport(
        withStore(context, over),
        COMPLETE,
        OP,
      );
      expect(report).toEqual(EMPTY);
    }
    expect(runs).toEqual([]);
  });

  it("is empty and starts no run when the goal has no sentence", async () => {
    const reviewed = { reviewer: REVIEWER };
    const { context, runs } = setup(answering(GAP), reviewed, "42. --");
    expect(await completenessReport(context, COMPLETE, OP)).toEqual(EMPTY);
    expect(runs).toEqual([]);
  });
});

describe("completenessReport", () => {
  const limitations = [
    `Requirement 2 of the goal has no covering node or test: "No malloc." (${NOTE})`,
    "1 requirement(s) of the goal are not covered; write the missing files and tests, place them with extend_invention_tree, then build.",
  ];

  it("counts the requirements and reports no limitation when all are covered", async () => {
    const { context } = setup(answering(FULL));
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report).toStrictEqual({
      fields: { completeness: { requirements: 2, uncovered: [] } },
      limitations: [],
    });
  });

  it("lists an uncovered sentence and points the next step at extend_invention_tree", async () => {
    const { context } = setup(answering(GAP));
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report.fields.completeness).toStrictEqual({
      requirements: 2,
      uncovered: [{ id: 2, sentence: "No malloc.", note: NOTE }],
      suggested_next: "extend_invention_tree",
    });
    expect(report.limitations).toEqual(limitations);
    expect(report.fields.next).toStrictEqual({
      action: "complete",
      node_id: "1",
      title: "T1",
      goal: GOAL,
      guidance: expect.stringContaining("extend_invention_tree"),
    });
    expect(report.fields.next?.guidance).toContain("(ids 2 in completeness");
    expect("spend" in report).toBe(false);
  });

  it("does not take a cover claimed with a node the ledger lacks", async () => {
    const claimed = { requirements: [covered(1), covered(2, ["1.9"])] };
    const { context } = setup(answering(claimed));
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report.fields.completeness?.uncovered).toStrictEqual([
      {
        id: 2,
        sentence: "No malloc.",
        note: "covered was claimed without an existing node and a test",
      },
    ]);
    expect(report.limitations).toHaveLength(2);
  });

  it("runs the preset's completeness command on the brief named critic", async () => {
    const fake = setup(answering(FULL));
    const { signal } = new AbortController();
    await completenessReport(fake.context, { ...COMPLETE, signal }, OP);
    expect(fake.presets).toStrictEqual([
      ["claude", DEFAULT_PLANNER_MODEL, { answer: "completeness" }],
    ]);
    const command = ["reviewer", "claude", "/briefs/critic.md"];
    expect(fake.runs).toEqual([{ command, timeoutMs: 5000 }]);
    expect(fake.signals).toHaveLength(1);
    expect(fake.signals[0]).toBe(signal);
    // The run has one brief, `critic`; the map IA keeps is written after it.
    expect([...fake.briefs.keys()]).toEqual(["critic", "critic-map"]);
    const brief = fake.briefs.get("critic") ?? "";
    expect(brief.split("\n")[0]).toBe("# Completeness check of clib");
    expect(brief).toContain("R1. A pool allocator.\nR2. No malloc.");
    expect(brief).toContain(
      "- `1.1` T1.1 (buildable, ready_to_build): files `src/pool.c`; tests none",
    );
  });

  it("runs an explicit reviewer command, and takes the answer from its output", async () => {
    const reviewer = {
      command: ["my-critic", "--json"],
      timeout_ms: 9000,
    };
    const tail = `Here is the map.\n${JSON.stringify(FULL)}\n`;
    const fake = setup(() => ran(0, tail), { reviewer });
    const report = await completenessReport(fake.context, COMPLETE, OP);
    const command = ["my-critic", "--json", "/briefs/critic.md"];
    expect(fake.runs).toEqual([{ command, timeoutMs: 9000 }]);
    expect(fake.presets).toEqual([]);
    // A block without the completeness field asks for the critic, as the schema's default does.
    expect(report.fields.completeness?.requirements).toBe(2);
    expect(report.limitations).toEqual([]);
  });

  it("carries the spend in completeness and at the top level", async () => {
    const paid = setup(answering(FULL, SPEND)).context;
    expect(await completenessReport(paid, COMPLETE, OP)).toStrictEqual({
      fields: {
        completeness: { requirements: 2, uncovered: [], spend: SPEND },
      },
      limitations: [],
      spend: SPEND,
    });
    const gapped = setup(answering(GAP, SPEND)).context;
    const report = await completenessReport(gapped, COMPLETE, OP);
    expect(report.spend).toEqual(SPEND);
    expect(report.fields.completeness?.spend).toEqual(SPEND);
    expect(report.limitations).toEqual(limitations);
  });
});

describe("completenessReport map and sentence limit", () => {
  const MAP_WRITE = "The completeness map could not be written: ";
  /** A goal of `count` one-line sentences. */
  const goalOf = (count: number): string =>
    Array.from(
      { length: count },
      (_, at) => `Requirement number ${at + 1} holds.`,
    ).join(" ");
  /** An answer that covers the requirements 1 to `count`. */
  const covering = (count: number) => ({
    requirements: Array.from({ length: count }, (_, at) => covered(at + 1)),
  });
  const reviewed = { reviewer: REVIEWER };

  it("keeps the map as IA accepted it in the brief named critic-map", async () => {
    const { context, briefs } = setup(answering(GAP));
    await completenessReport(context, COMPLETE, OP);
    const map = briefs.get("critic-map") ?? "";
    const bullets = [
      "- R1, covered: A pool allocator.",
      "  - nodes: `1.1`",
      "  - tests: `tests/test_pool.c`",
      "- R2, not covered: No malloc.",
      "  - nodes: none",
      "  - tests: none",
      `  - note: ${NOTE}`,
    ];
    expect(map.startsWith("# Completeness map\n\n")).toBe(true);
    expect(map.endsWith(`\n\n${bullets.join("\n")}\n`)).toBe(true);
  });

  it("records a claim IA did not take as not covered, with what it named", async () => {
    const claimed = { requirements: [covered(1), covered(2, ["1.9"])] };
    const { context, briefs } = setup(answering(claimed));
    await completenessReport(context, COMPLETE, OP);
    expect(briefs.get("critic-map")).toContain(
      "- R2, not covered: No malloc.\n  - nodes: `1.9`\n  - tests: `tests/test_pool.c`\n  - note: covered was claimed without an existing node and a test\n",
    );
  });

  it("writes no map when the critic gave no usable answer", async () => {
    const failed = setup(() => ran(2, "boom"));
    await completenessReport(failed.context, COMPLETE, OP);
    expect([...failed.briefs.keys()]).toEqual(["critic"]);
    const prose = setup(() => ran(0, "Everything is covered."));
    await completenessReport(prose.context, COMPLETE, OP);
    expect([...prose.briefs.keys()]).toEqual(["critic"]);
  });

  it("reports a map that cannot be written and leaves the report as it is", async () => {
    const { context } = setup(answering(GAP, SPEND));
    const whole = await completenessReport(context, COMPLETE, OP);
    expect(whole.limitations).toHaveLength(2);
    /** The whole report with one more limitation: why the map was not written. */
    const unwritten = (reason: string) => ({
      ...whole,
      limitations: [...whole.limitations, `${MAP_WRITE}${reason}`],
    });
    const refusing = withStore(context, {
      writeAgentBrief: async (_ws: string, name: string) =>
        name === "critic-map"
          ? failure("No space left\non device")
          : ok(`/briefs/${name}.md`),
    });
    const refused = await completenessReport(refusing, COMPLETE, OP);
    expect(refused).toStrictEqual(unwritten("No space left on device"));
    const rejecting = withStore(context, {
      writeAgentBrief: async (_ws: string, name: string) => {
        if (name === "critic-map") throw new Error("the disk broke");
        return ok(`/briefs/${name}.md`);
      },
    });
    const rejected = await completenessReport(rejecting, COMPLETE, OP);
    expect(rejected).toStrictEqual(unwritten("the disk broke"));
  });

  it("reports the sentences after the first 40 as not checked", async () => {
    const { context } = setup(answering(covering(40)), reviewed, goalOf(42));
    expect(await completenessReport(context, COMPLETE, OP)).toStrictEqual({
      fields: { completeness: { requirements: 40, uncovered: [] } },
      limitations: [
        "2 requirement sentence(s) of the goal after the first 40 were not checked.",
      ],
    });
    const exact = setup(answering(covering(40)), reviewed, goalOf(40));
    const report = await completenessReport(exact.context, COMPLETE, OP);
    expect(report.limitations).toEqual([]);
  });

  it("puts the unchecked line after the lines of the uncovered requirements", async () => {
    const { context } = setup(answering(covering(39)), reviewed, goalOf(41));
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report.fields.completeness?.requirements).toBe(40);
    expect(report.limitations).toEqual([
      'Requirement 40 of the goal has no covering node or test: "Requirement number 40 holds." (the critic did not judge it)',
      "1 requirement(s) of the goal are not covered; write the missing files and tests, place them with extend_invention_tree, then build.",
      "1 requirement sentence(s) of the goal after the first 40 were not checked.",
    ]);
  });
});

describe("completenessReport failures", () => {
  const explicit = { reviewer: { ...REVIEWER, command: ["my-critic"] } };

  it("reports an answer that is not JSON or breaks the schema as a critic that did not run", async () => {
    const prose = setup(() => ran(0, "Everything is covered.")).context;
    expect(await completenessReport(prose, COMPLETE, OP)).toStrictEqual({
      fields: {},
      limitations: [`${DID_NOT_RUN}The answer is not valid JSON.`],
    });
    const short = { requirements: [{ id: 1, covered: true }] };
    const { context } = setup(answering(short, SPEND));
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report.fields).toEqual({});
    expect(report.limitations).toHaveLength(1);
    expect(report.limitations[0]).toMatch(
      /^The completeness critic did not run: requirements\.0\.nodes: \S/u,
    );
    expect(report.spend).toEqual(SPEND);
  });

  it("reports a run that cannot start with its reason", async () => {
    const { context } = setup(() => failure("spawn reviewer ENOENT"));
    expect(await completenessReport(context, COMPLETE, OP)).toStrictEqual({
      fields: {},
      limitations: [`${DID_NOT_RUN}spawn reviewer ENOENT`],
    });
    const loggedOut = setup(() => ran(1, "  claude is not\nlogged in \n"));
    const report = await completenessReport(loggedOut.context, COMPLETE, OP);
    const reason = "claude is not logged in";
    expect(report.limitations).toEqual([`${DID_NOT_RUN}${reason}`]);
  });

  it("reports a failed run on one line, with the spend it reported", async () => {
    const { context } = setup(() => ran(2, "boom\n  line two\n"), explicit);
    expect(await completenessReport(context, COMPLETE, OP)).toStrictEqual({
      fields: {},
      limitations: [`${DID_NOT_RUN}The agent exited with 2. boom line two`],
    });
    const costly = setup(({ costs }) => {
      costs.set("critic", SPEND);
      return ran(1, "the answer broke its schema");
    });
    const paid = await completenessReport(costly.context, COMPLETE, OP);
    expect(paid).toStrictEqual({
      fields: {},
      limitations: [
        `${DID_NOT_RUN}The agent exited with 1. the answer broke its schema`,
      ],
      spend: SPEND,
    });
  });

  it("reports a reviewer without a command or a preset and starts no run", async () => {
    const reviewer = { lenses: [], timeout_ms: 1000, completeness: true };
    const { context, runs } = setup(answering(FULL), { reviewer });
    const report = await completenessReport(context, COMPLETE, OP);
    expect(report.limitations).toEqual([
      `${DID_NOT_RUN}The reviewer has no command; declare command or preset in .ia/config.json.`,
    ]);
    expect(runs).toEqual([]);
  });

  it("reports a probe that cannot expand the preset and starts no run", async () => {
    const { context, runs, briefs } = setup(answering(FULL));
    const probe = {} as unknown as AgentContext["probe"];
    const bare: AgentContext = { ...context, probe };
    const report = await completenessReport(bare, COMPLETE, OP);
    expect(report).toStrictEqual({
      fields: {},
      limitations: [
        `${DID_NOT_RUN}This probe cannot expand the reviewer preset claude.`,
      ],
    });
    expect(runs).toEqual([]);
    expect(briefs.size).toBe(0);
  });

  it("reports a run that timed out", async () => {
    const { context } = setup(() => ran(null, "still reading\n", true));
    expect(await completenessReport(context, COMPLETE, OP)).toStrictEqual({
      fields: {},
      limitations: [`${DID_NOT_RUN}The agent timed out. still reading`],
    });
  });

  it("reports a store that cannot write agent briefs", async () => {
    const { context, runs } = setup(answering(FULL));
    const bare = withStore(context, { writeAgentBrief: undefined });
    const report = await completenessReport(bare, COMPLETE, OP);
    expect(report.limitations).toEqual([
      `${DID_NOT_RUN}This store cannot write agent briefs.`,
    ]);
    expect(runs).toEqual([]);
  });

  it("never throws: a port that rejects is a critic that did not run", async () => {
    const { context } = setup(answering(FULL));
    const rejecting = withStore(context, {
      readConfig: async () => {
        throw new Error("the disk broke");
      },
    });
    const report = await completenessReport(rejecting, COMPLETE, OP);
    expect(report).toStrictEqual({
      fields: {},
      limitations: [`${DID_NOT_RUN}the disk broke`],
    });
  });
});
