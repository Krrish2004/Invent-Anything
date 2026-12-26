import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { DEFAULT_PLANNER_MODEL } from "../../domain/invention/inventionModels.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import {
  reviewerBlock,
  reviewerCommand,
  runAgent,
  type AgentContext,
  type AgentRun,
  type InventionAgentProbe,
} from "./InventionAgentRun.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { RunResult } from "./InventionRunStart.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const OP = "test_operation";
const NAME = "review-1.2-contract";
const SPEND: InventionSpend = {
  usd: 0.25,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
};

/** What lies beside the briefs of the fake workspace: answer and cost files by brief name. */
interface Files {
  readonly answers: Map<string, string>;
  readonly costs: Map<string, InventionSpend>;
}

/** The agent of one test: what it leaves beside its brief and how its run ends. */
type Agent = (files: Files) => RunResult;

const ran = (exit_code: number | null, output_tail = "", timed_out = false) =>
  ok({ exit_code, output_tail, timed_out, duration_ms: 1 }) as RunResult;

const failure = (userMessage: string) =>
  err(new AnalysisInputError(OP, { userMessage }));

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  workspace: WS,
  name: NAME,
  brief: "# Review node 1.2",
  command: ["reviewer", "--json"],
  timeoutMs: 1000,
  preset: false,
  operation: OP,
  ...over,
});

/**
 * A fake workspace whose store keeps briefs, answers and costs by name and whose probe calls
 * `agent` in place of a process. `log` lists the port calls in order; `operations` lists the
 * operation each store port call carries.
 */
const setup = (agent: Agent = () => ran(0, "tail answer")) => {
  const files: Files = {
    answers: new Map<string, string>(),
    costs: new Map<string, InventionSpend>(),
  };
  const briefs = new Map<string, string>();
  const commands: (readonly string[])[] = [];
  const limits: { timeoutMs: number; signal: AbortSignal | undefined }[] = [];
  const log: string[] = [];
  const operations: string[] = [];
  const store = {
    writeAgentBrief: async (
      _ws: string,
      name: string,
      text: string,
      operation: string,
    ) => {
      log.push(`write ${name}`);
      operations.push(operation);
      briefs.set(name, text);
      return ok(`/briefs/${name}.md`);
    },
    takeAgentAnswer: async (_ws: string, name: string, operation: string) => {
      log.push(`answer ${name}`);
      operations.push(operation);
      const text = files.answers.get(name) ?? null;
      files.answers.delete(name);
      return ok(text);
    },
    takeAgentCost: async (_ws: string, name: string, operation: string) => {
      log.push(`cost ${name}`);
      operations.push(operation);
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
      log.push("run");
      commands.push(command);
      limits.push({ timeoutMs, signal });
      return agent(files);
    },
  } as unknown as AgentContext["probe"];
  const context: AgentContext = { store, probe, queue: new WorkspaceQueue() };
  return { context, files, briefs, commands, limits, log, operations };
};

/** The context with another store in place of its own. */
const withStore = (context: AgentContext, store: object): AgentContext => ({
  ...context,
  store: store as unknown as AgentContext["store"],
});

describe("runAgent", () => {
  it("writes the brief under its name and appends its path as the last argv word", async () => {
    const { context, briefs, commands, limits, operations } = setup();
    const { signal } = new AbortController();
    const result = await runAgent(context, run(), signal);
    expect(result).toStrictEqual({ answer: ok("tail answer") });
    expect([...briefs]).toEqual([[NAME, "# Review node 1.2"]]);
    expect(commands).toEqual([["reviewer", "--json", `/briefs/${NAME}.md`]]);
    expect(limits).toHaveLength(1);
    expect(limits[0]?.timeoutMs).toBe(1000);
    expect(limits[0]?.signal).toBe(signal);
    // The success path makes five store calls, each carrying the run's operation.
    expect(operations).toEqual([OP, OP, OP, OP, OP]);
  });

  it("takes the answer file over the output tail, once", async () => {
    const { context, files } = setup(({ answers }) => {
      answers.set(NAME, '{"findings":[]}');
      return ran(0, "noise on stdout");
    });
    const result = await runAgent(context, run());
    expect(result).toStrictEqual({ answer: ok('{"findings":[]}') });
    expect(files.answers.size).toBe(0);
  });

  it("uses the output tail when the agent wrote no answer file", async () => {
    const { context } = setup(() => ran(0, '{"findings":[]}\n'));
    const result = await runAgent(context, run());
    expect(result).toStrictEqual({ answer: ok('{"findings":[]}\n') });
  });

  it("drops a stale answer and a stale cost of the name before the run", async () => {
    const { context, files, log } = setup(() => ran(0, "fresh"));
    files.answers.set(NAME, "stale answer");
    files.costs.set(NAME, SPEND);
    files.answers.set("review-1.2-coverage", "of another run");
    const result = await runAgent(context, run({ preset: true }));
    expect(result).toStrictEqual({ answer: ok("fresh") });
    expect(log).toEqual([
      `answer ${NAME}`,
      `cost ${NAME}`,
      `write ${NAME}`,
      "run",
      `cost ${NAME}`,
      `answer ${NAME}`,
    ]);
    expect([...files.answers.keys()]).toEqual(["review-1.2-coverage"]);
  });

  it("reports the spend of the cost file and none without one", async () => {
    const costed = setup(({ costs }) => {
      costs.set(NAME, SPEND);
      return ran(0, "tail");
    });
    const paid = await runAgent(costed.context, run({ preset: true }));
    expect(paid).toStrictEqual({ answer: ok("tail"), spend: SPEND });
    const free = await runAgent(setup().context, run({ preset: true }));
    expect(free).toStrictEqual({ answer: ok("tail answer") });
    expect("spend" in free).toBe(false);
  });

  it("takes any service context once the ports are extended", async () => {
    const service: InventionServiceContext = setup().context;
    const result = await runAgent(service, run());
    expect(result.answer).toEqual(ok("tail answer"));
  });

  it("uses the output tail and reports no spend when the store takes neither file", async () => {
    const { context } = setup(() => ran(0, "tail"));
    const { writeAgentBrief } = context.store;
    const bare = withStore(context, { writeAgentBrief });
    const result = await runAgent(bare, run({ preset: true }));
    expect(result).toStrictEqual({ answer: ok("tail") });
  });
});

describe("runAgent faults", () => {
  it("drops stale faults, then reports the current fault and spend", async () => {
    const { context, log } = setup(({ costs }) => {
      costs.set(NAME, SPEND);
      return ran(1, "limit");
    });
    const fault = { class: "provider_limit", detail: "limit" };
    const faults = [{ class: "provider_error" }, fault];
    const result = await runAgent(
      withStore(context, {
        ...context.store,
        takeRunFault: async (ws: string, name: string, op: string) => {
          expect([ws, name, op]).toEqual([WS, NAME, OP]);
          log.push("fault");
          return ok(faults.shift() ?? null);
        },
      }),
      run({ preset: true }),
    );
    expect(result).toEqual({
      answer: err("The agent exited with 1.\nlimit"),
      spend: SPEND,
      fault,
    });
    expect(log.filter((step) => step === "run" || step === "fault")).toEqual([
      "fault",
      "run",
      "fault",
    ]);
  });

  it("distinguishes a host refusal from a missing agent command", async () => {
    const { context } = setup(() =>
      err(
        new AnalysisInputError(OP, { userMessage: "No memory" }, [
          {
            path: ["workspace"],
            reason: "invalid_value",
            observed: { fault: "host_short" },
          },
        ]),
      ),
    );
    const result = await runAgent(context, run());
    expect(result.fault).toEqual({ class: "host_short", detail: "No memory" });
    expect(result.notStarted).toBeUndefined();
  });
});

describe("runAgent failures", () => {
  it("gives the exit code and the output of a run that exited non-zero", async () => {
    const { context, log } = setup(({ answers }) => {
      answers.set(NAME, "half an answer");
      return ran(2, "boom\n");
    });
    const result = await runAgent(context, run());
    expect(result).toStrictEqual({
      answer: err("The agent exited with 2.\nboom"),
    });
    // The answer file of a failed run is not read.
    expect(log.at(-1)).toBe(`cost ${NAME}`);
    const quiet = await runAgent(setup(() => ran(3)).context, run());
    expect(quiet).toStrictEqual({ answer: err("The agent exited with 3.") });
  });

  it("says that a run timed out, with its output", async () => {
    const { context } = setup(() => ran(null, "still reading", true));
    const result = await runAgent(context, run({ preset: true }));
    expect(result).toStrictEqual({
      answer: err("The agent timed out.\nstill reading"),
    });
  });

  it("cuts a long output in the failure text", async () => {
    const long = "x".repeat(500);
    const kept = `${"x".repeat(399)}…`;
    const exited = await runAgent(setup(() => ran(2, long)).context, run());
    expect(exited).toStrictEqual({
      answer: err(`The agent exited with 2.\n${kept}`),
    });
    const late = setup(() => ran(null, long, true)).context;
    expect(await runAgent(late, run())).toStrictEqual({
      answer: err(`The agent timed out.\n${kept}`),
    });
  });

  it("reports a run that could not be spawned as not started", async () => {
    const { context } = setup(() => failure("spawn reviewer ENOENT"));
    const result = await runAgent(context, run());
    expect(result).toStrictEqual({
      answer: err("The agent could not run: spawn reviewer ENOENT"),
      notStarted: "spawn reviewer ENOENT",
    });
  });

  it("calls a preset run that exited non-zero without a cost not started", async () => {
    const { context } = setup(() => ran(1, "  claude is not logged in \n"));
    const result = await runAgent(context, run({ preset: true }));
    expect(result).toStrictEqual({
      answer: err("The agent exited with 1.\n  claude is not logged in"),
      notStarted: "claude is not logged in",
    });
  });

  it("counts a preset run that wrote a cost as started, whatever its exit", async () => {
    const { context } = setup(({ costs }) => {
      costs.set(NAME, SPEND);
      return ran(1, "the answer broke its schema");
    });
    const result = await runAgent(context, run({ preset: true }));
    expect(result).toStrictEqual({
      answer: err("The agent exited with 1.\nthe answer broke its schema"),
      spend: SPEND,
    });
  });

  it("counts a cost file that cannot be read as no cost", async () => {
    const { context } = setup(() => ran(1, "refused"));
    const broken = withStore(context, {
      ...context.store,
      takeAgentCost: async () => failure("not a valid spend record"),
    });
    const result = await runAgent(broken, run({ preset: true }));
    expect(result.notStarted).toBe("refused");
    expect("spend" in result).toBe(false);
  });

  it("does not call a preset run not started when the store keeps no costs", async () => {
    const { context } = setup(() => ran(1, "refused"));
    const { writeAgentBrief } = context.store;
    const costless = withStore(context, { writeAgentBrief });
    const result = await runAgent(costless, run({ preset: true }));
    expect(result).toStrictEqual({
      answer: err("The agent exited with 1.\nrefused"),
    });
  });

  it("refuses a store that cannot write agent briefs and starts no run", async () => {
    const { context, log } = setup();
    const result = await runAgent(withStore(context, {}), run());
    expect(result).toStrictEqual({
      answer: err("This store cannot write agent briefs."),
    });
    expect(log).toEqual([]);
  });

  it("gives the message of a failed brief write and starts no run", async () => {
    const { context, log } = setup();
    const full = withStore(context, {
      ...context.store,
      writeAgentBrief: async () => failure("The disk is full"),
    });
    const result = await runAgent(full, run());
    expect(result).toStrictEqual({ answer: err("The disk is full") });
    expect(log).not.toContain("run");
  });

  it("turns a port that rejects into the answer's error", async () => {
    const { context } = setup(() => {
      throw new Error("the probe broke");
    });
    const result = await runAgent(context, run());
    expect(result).toStrictEqual({
      answer: err("The agent could not run: the probe broke"),
    });
  });

  it("retains paid spend when the probe rejects after the provider answers", async () => {
    const { context } = setup(({ costs }) => {
      costs.set(NAME, SPEND);
      throw new Error("could not collect output");
    });
    expect(await runAgent(context, run())).toEqual({
      answer: err("The agent could not run: could not collect output"),
      spend: SPEND,
    });
  });
});

/** A probe whose reviewer preset records its arguments. */
const presetProbe = () => {
  const calls: unknown[][] = [];
  const probe: InventionAgentProbe = {
    reviewerPreset: (preset, model, options) => {
      calls.push([preset, model, options]);
      return ["rea", "invention-reviewer", preset, model, options.answer];
    },
  };
  return { probe, calls };
};

describe("reviewerCommand", () => {
  it("lets an explicit command win over the preset", () => {
    const { probe, calls } = presetProbe();
    const reviewer = {
      command: ["my-reviewer", "--json"],
      preset: "claude" as const,
      model: "haiku",
    };
    expect(reviewerCommand(probe, reviewer, "review", OP)).toEqual(
      ok({ command: ["my-reviewer", "--json"], preset: false }),
    );
    expect(calls).toEqual([]);
  });

  it("expands the preset with the planner's default model and no run cap", () => {
    const { probe, calls } = presetProbe();
    const chosen = reviewerCommand(probe, { preset: "claude" }, "review", OP);
    const command = [
      "rea",
      "invention-reviewer",
      "claude",
      DEFAULT_PLANNER_MODEL,
      "review",
    ];
    expect(chosen).toEqual(ok({ command, preset: true }));
    expect(calls).toStrictEqual([
      ["claude", DEFAULT_PLANNER_MODEL, { answer: "review" }],
    ]);
  });

  it("passes the configured model, the answer kind and the run cap to the preset", () => {
    const { probe, calls } = presetProbe();
    const reviewer = {
      preset: "claude" as const,
      model: "sonnet",
      max_run_usd: 2,
    };
    const chosen = reviewerCommand(probe, reviewer, "completeness", OP);
    expect(chosen.ok && chosen.value.preset).toBe(true);
    expect(chosen.ok && chosen.value.command.slice(-2)).toEqual([
      "sonnet",
      "completeness",
    ]);
    expect(calls).toStrictEqual([
      ["claude", "sonnet", { answer: "completeness", maxRunUsd: 2 }],
    ]);
  });

  it("refuses a preset the probe cannot expand", () => {
    const refused = reviewerCommand({}, { preset: "claude" }, "review", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    expect(refused.error).toMatchObject({
      operation: OP,
      conformsToInputContract: true,
      userMessage: "This probe cannot expand the reviewer preset claude.",
    });
  });

  it("refuses a reviewer with neither a command nor a preset", () => {
    const { probe, calls } = presetProbe();
    const refused = reviewerCommand(probe, { model: "opus" }, "review", OP);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    expect(refused.error).toMatchObject({
      operation: OP,
      conformsToInputContract: true,
      userMessage:
        "The reviewer has no command; declare command or preset in .ia/config.json.",
    });
    expect(calls).toEqual([]);
  });
});

describe("reviewerBlock", () => {
  interface Reviewer {
    readonly preset: "claude";
    readonly lenses: readonly string[];
  }

  it("returns the reviewer block of the workspace config", async () => {
    const reviewer: Reviewer = { preset: "claude", lenses: ["contract"] };
    const asked: string[][] = [];
    const context = withStore(setup().context, {
      readConfig: async (workspace: string, operation: string) => {
        asked.push([workspace, operation]);
        return ok({ test_runner: { command: ["vitest", "run"] }, reviewer });
      },
    });
    expect(await reviewerBlock<Reviewer>(context, WS, OP)).toBe(reviewer);
    expect(asked).toEqual([[WS, OP]]);
  });

  it("is undefined when the config has no reviewer block", async () => {
    const context = withStore(setup().context, {
      readConfig: async () => ok({ registries: ["npm"] }),
    });
    expect(await reviewerBlock<Reviewer>(context, WS, OP)).toBeUndefined();
  });

  it("is undefined after a failed read", async () => {
    const context = withStore(setup().context, {
      readConfig: async () => failure("config.json is not valid"),
    });
    expect(await reviewerBlock<Reviewer>(context, WS, OP)).toBeUndefined();
  });

  it("is undefined when the store reads no config", async () => {
    const context = withStore(setup().context, {});
    expect(await reviewerBlock<Reviewer>(context, WS, OP)).toBeUndefined();
  });
});
