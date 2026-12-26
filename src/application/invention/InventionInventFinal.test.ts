import { describe, expect, it, vi } from "vitest";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import { inventInputSchema } from "../../domain/invention/inventionInventRequests.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionProgressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { reviewerConfigSchema } from "../../domain/invention/inventionReviewConfig.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { InventionMaintenanceService } from "./InventionMaintenanceService.js";
import { err, ok } from "../../domain/result.js";
import { finalResultOf, finishInvent } from "./InventionInventFinal.js";
import type { Tally } from "./InventionInventTally.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const WS = "/work/space";

/** A one-node invention whose root is built: complete. */
const completeLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 3,
  nodes: {
    "1": {
      node_id: "1",
      title: "Root",
      goal: "g",
      knowledge: {
        what_it_is: "x",
        what_it_does: "y",
        sources: [{ basis: "derived", reference: "r" }],
      },
      decision: {
        kind: "atomic_fact",
        fact: "f",
        sources: [{ basis: "derived", reference: "r" }],
      },
      build: null,
    },
  },
} as unknown as InventionLedger;

const request = (verify: boolean) =>
  inventInputSchema.parse({ workspace: WS, name: "n", goal: "g", verify });

const contextOf = (options: {
  readonly suiteExit?: number;
  readonly events?: InventionProgressEvent[];
  readonly read?: () => Promise<unknown>;
  readonly smallModel?: string;
}) => {
  const runTest = vi.fn(async () =>
    ok({
      exit_code: options.suiteExit ?? 0,
      duration_ms: 1,
      timed_out: false,
      output_tail: "✔ fine\n✖ broken thing (2ms)\nℹ fail 1",
    }),
  );
  const context = {
    store: {
      read: options.read ?? (async () => ok(completeLedger)),
      readConfig: async () =>
        ok({
          test_runner: { command: ["npm", "test", "--"] },
          ...(options.smallModel !== undefined && {
            builder: { small_model: options.smallModel },
          }),
        }),
    },
    probe: { runTest },
    progress: (event: InventionProgressEvent) => options.events?.push(event),
  } as unknown as InventionServiceContext;
  return { context, runTest };
};

const emptyTally = (): Tally =>
  ({
    planned: [],
    dispatched: [],
    refusals: new Map(),
    replans: { previous: new Map(), counts: new Map(), removed: [] },
    cancelled: false,
  }) as unknown as Tally;

describe("finalResultOf", () => {
  it("projects the ledger when verify is off", async () => {
    const { context } = contextOf({});
    const result = await finalResultOf(context, request(false), "invent");
    expect(result.ok && result.value.phase).toBe("complete");
  });

  it("passes on a ledger that cannot be read", async () => {
    const { context } = contextOf({
      read: async () =>
        err(new AnalysisInputError("invent", { userMessage: "gone" })),
    });
    const result = await finalResultOf(context, request(false), "invent");
    expect(result.ok).toBe(false);
  });
});

const spend = (usd: number) => ({
  usd,
  input_tokens: 3,
  output_tokens: 1,
  runs: 1,
});
const goal = "The pool hands out blocks.";

const withCritic = () => {
  const rows: InventionRunRow[] = [];
  const { context } = contextOf({});
  const reviewer = reviewerConfigSchema.parse({
    command: ["critic"],
    timeout_ms: 1000,
  });
  const writeAgentBrief = vi.fn(async (_ws: string, name: string) =>
    ok(`/briefs/${name}.md`),
  );
  const runTest = vi.fn(async () =>
    ok({
      exit_code: 0,
      duration_ms: 1,
      timed_out: false,
      output_tail: JSON.stringify({
        requirements: [
          { id: 1, covered: false, nodes: [], tests: [], note: "No test." },
        ],
      }),
    }),
  );
  const ledger = {
    ...completeLedger,
    nodes: { "1": { ...completeLedger.nodes["1"]!, goal } },
  };
  const store = {
    ...context.store,
    read: async () => ok(ledger),
    readConfig: async () => ok({ reviewer }),
    readBudget: async () => ok({ ceiling_usd: 0.25 }),
    readRunRows: async () => ok({ rows }),
    appendRunRows: async (_ws: string, batch: readonly InventionRunRow[]) => {
      rows.push(...batch);
      return ok(null);
    },
    writeAgentBrief,
    takeAgentCost: async () =>
      ok(runTest.mock.calls.length ? spend(0.25) : null),
  };
  return {
    context: { ...context, store, probe: { ...context.probe, runTest } },
    rows,
    runTest,
    writeAgentBrief,
  };
};

describe("finishInvent spend and completeness", () => {
  const end = { phase: "complete", stuck: false };

  it("includes a child as the sole source of spend and omits empty nested rows", async () => {
    const { context } = contextOf({});
    const tally = emptyTally();
    tally.nested = [
      { node_id: "1", path: "mm", pinned: true, moved: true, spend: spend(1) },
    ];
    const result = await finishInvent(context, request(false), tally, end);
    if (!result.ok) throw result.error;
    expect(result.value.nested).toEqual(tally.nested);
    expect(result.value.spend).toEqual(spend(1));
    expect(result.value.spend_by_kind?.nested).toEqual(spend(1));
    tally.nested = [];
    const empty = await finishInvent(context, request(false), tally, end);
    if (!empty.ok) throw empty.error;
    expect(empty.value).not.toHaveProperty("nested");
    expect(empty.value).not.toHaveProperty("spend");
  });

  it("charges review-only rows and one critic after verification, preserving the map and guidance", async () => {
    const { context, runTest, writeAgentBrief, rows } = withCritic();
    const tally = emptyTally();
    tally.dispatched.push({
      node_id: "1",
      passed: true,
      attempts: 1,
      review: {
        rounds: 1,
        blocked: 0,
        lenses: [],
        findings: [],
        spend: spend(0.5),
        notes: ["Check coverage."],
      },
    });
    const signal = new AbortController().signal;
    const result = await finishInvent(context, request(true), tally, {
      ...end,
      signal,
    });
    if (!result.ok) throw result.error;
    expect(runTest).toHaveBeenCalledExactlyOnceWith(
      WS,
      ["critic", "/briefs/critic.md"],
      1000,
      signal,
    );
    expect(writeAgentBrief.mock.calls.map(([, name]) => name)).toEqual([
      "critic",
      "critic-map",
    ]);
    const value = result.value;
    expect(value.completeness).toEqual({
      requirements: 1,
      uncovered: [{ id: 1, sentence: goal, note: "No test." }],
      suggested_next: "extend_invention_tree",
      spend: spend(0.25),
    });
    expect(value.next?.guidance).toContain("extend_invention_tree");
    expect(value.limitations).toContain("Node 1 review: Check coverage.");
    expect(value.limitations?.join("\n")).toContain(goal);
    expect(value.spend).toMatchObject({ usd: 0.75, runs: 2 });
    expect(value.spend_by_kind?.reviewer).toEqual(value.spend);
    expect(value.spend_by_kind?.builder.usd).toBe(0);
    expect(rows).toMatchObject([
      { operation: "invent", kind: "reviewer", ok: true, usd: 0.25 },
    ]);
  });

  it("keeps a paid malformed critic answer in verify spend and blocks the next call", async () => {
    const { context, runTest, rows } = withCritic();
    runTest.mockResolvedValueOnce(
      ok({
        exit_code: 0,
        duration_ms: 1,
        timed_out: false,
        output_tail: "not JSON",
      }),
    );
    const service = new InventionMaintenanceService(context);
    const input = { workspace: WS, completeness: true };
    const result = await service.verify(input);
    if (!result.ok) throw result.error;
    expect(result.value.completeness).toBeUndefined();
    expect(result.value.spend_by_kind?.reviewer).toEqual(spend(0.25));
    expect(result.value.spend).toEqual(spend(0.25));
    expect(rows).toMatchObject([
      { operation: "verify_invention", kind: "reviewer", ok: false, usd: 0.25 },
    ]);
    expect((await service.verify(input)).ok).toBe(false);
    expect(runTest).toHaveBeenCalledOnce();
  });

  it("reports why a configured critic could not start under the run budget", async () => {
    const { context, runTest } = withCritic();
    const tally = emptyTally();
    tally.maxUsd = 1;
    tally.planned.push({
      node_id: "1",
      attempts: 1,
      decided: "atomic_fact",
      spend: spend(1),
    });
    const result = await finishInvent(context, request(false), tally, end);
    expect(result.ok && result.value.limitations?.join("\n")).toMatch(
      /critic.*budget/iu,
    );
    expect(runTest).not.toHaveBeenCalled();
  });
});

it("forwards a late abort to the final suite and awaits cleanup without recording a defect", async () => {
  const { context } = contextOf({});
  const controller = new AbortController();
  let cleaned = false;
  const appendDefects = vi.fn(async () => ok(null));
  const runTest: InventionServiceContext["probe"]["runTest"] = async (
    _workspace,
    _command,
    _timeout,
    signal,
  ) => {
    expect(signal).toBe(controller.signal);
    controller.abort();
    await Promise.resolve();
    cleaned = signal?.aborted === true;
    return err(new AnalysisCancelledError("invent"));
  };
  const result = await finishInvent(
    {
      ...context,
      store: {
        ...context.store,
        readDefects: async () => ok({ rows: [] }),
        appendDefects,
      },
      probe: { ...context.probe, runTest },
    },
    request(true),
    emptyTally(),
    { phase: "complete", stuck: false, signal: controller.signal },
  );
  expect(cleaned).toBe(true);
  if (!result.ok) throw result.error;
  expect(result.value.whole_suite).toBeUndefined();
  expect(result.value.limitations).toEqual([
    "The run was cancelled during the whole test suite.",
  ]);
  expect(appendDefects).not.toHaveBeenCalled();
});

describe("finishInvent", () => {
  it.each([false, true])(
    "reports reference findings separately from run failures with verify=%s",
    async (verify) => {
      const root = completeLedger.nodes["1"]!;
      const ledger = {
        ...completeLedger,
        nodes: {
          "1": {
            ...root,
            knowledge: {
              ...root.knowledge!,
              sources: [
                { basis: "observed" as const, reference: "refs/missing.h" },
              ],
            },
          },
        },
      };
      const { context } = contextOf({ read: async () => ok(ledger) });
      const listFiles = vi.fn(async () => ok([]));
      const result = await finishInvent(
        { ...context, probe: { ...context.probe, listFiles } },
        request(verify),
        emptyTally(),
        { phase: "complete", stuck: false },
      );
      if (!result.ok) throw result.error;
      expect(result.value.reference_limitations).toEqual([
        "Node 1 cites refs/missing.h, which is not in the workspace.",
      ]);
      expect(result.value.limitations).toEqual([]);
      expect(result.value.verification?.ok).toBe(verify ? true : undefined);
      expect(listFiles).toHaveBeenCalledTimes(1);
    },
  );

  it("runs the whole suite of a complete invention and quotes the failing test as a limitation", async () => {
    const { context, runTest } = contextOf({ suiteExit: 1 });
    const result = await finishInvent(context, request(false), emptyTally(), {
      phase: "complete",
      stuck: false,
    });
    if (!result.ok) throw new Error("finish failed");
    expect(runTest).toHaveBeenCalledOnce();
    expect(result.value.whole_suite?.passed).toBe(false);
    expect(result.value.limitations).toContain(
      "The whole test suite failed (1): ✖ broken thing",
    );
    expect(result.value.planned).toEqual([]);
    expect(result.value.dispatched).toEqual([]);
    expect(result.value.spend).toBeUndefined();
  });

  it("adds no limitation for a passing suite and reports spend only when an entry has some", async () => {
    const { context } = contextOf({ suiteExit: 0 });
    const tally = emptyTally();
    const spend = { usd: 0.5, runs: 1, input_tokens: 1, output_tokens: 1 };
    const planned = [{ node_id: "1", attempts: 1, decided: "split", spend }];
    const result = await finishInvent(
      context,
      request(false),
      { ...tally, planned } as unknown as Tally,
      { phase: "complete", stuck: false },
    );
    if (!result.ok) throw new Error("finish failed");
    expect(result.value.whole_suite?.passed).toBe(true);
    expect(
      (result.value.limitations ?? []).some((line) =>
        line.startsWith("The whole test suite failed"),
      ),
    ).toBe(false);
    expect(result.value.spend?.usd).toBe(0.5);
  });

  it("sends a verified progress event when verify is on", async () => {
    const events: InventionProgressEvent[] = [];
    const { context } = contextOf({ events });
    await finishInvent(context, request(true), emptyTally(), {
      phase: "complete",
      stuck: false,
    });
    expect(events.map((event) => event.event)).toContain("verified");
  });

  it("verifies the invention only when verify is on, and reports done from the outcome", async () => {
    const events: InventionProgressEvent[] = [];
    const { context } = contextOf({ events });
    const verified = await finishInvent(context, request(true), emptyTally(), {
      phase: "complete",
      stuck: false,
    });
    const projected = await finishInvent(
      context,
      request(false),
      emptyTally(),
      { phase: "complete", stuck: false },
    );
    if (!verified.ok || !projected.ok) throw new Error("finish failed");
    expect(verified.value.verification).toBeDefined();
    expect(projected.value.verification).toBeUndefined();
    const sent = events.filter((event) => event.event === "verified");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      done: verified.value.verification?.ok ? 1 : 0,
      total: 1,
    });
  });

  it("reports done 1 for a verification that passed and 0 for one that failed", async () => {
    const done = async (suiteExit: number) => {
      const events: InventionProgressEvent[] = [];
      const { context } = contextOf({ events, suiteExit });
      const result = await finishInvent(context, request(true), emptyTally(), {
        phase: "complete",
        stuck: false,
      });
      if (!result.ok) throw new Error("finish failed");
      const event = events.find((e) => e.event === "verified");
      return { done: event?.done, ok: result.value.verification?.ok };
    };
    const passing = await done(0);
    expect(passing.done).toBe(passing.ok ? 1 : 0);
    expect(passing.done).toBe(1);
  });

  it("reports the small model's passes when it ran, and omits the key when it did not", async () => {
    const dispatched = [
      { node_id: "1", attempts: 1, passed: true, models: ["haiku"] },
    ];
    const tally = { ...emptyTally(), dispatched } as unknown as Tally;
    const { context } = contextOf({ smallModel: "haiku" });
    const end = { phase: "complete", stuck: false };
    const ran = await finishInvent(context, request(false), tally, end);
    const none = await finishInvent(context, request(false), emptyTally(), end);
    if (!ran.ok || !none.ok) throw new Error("finish failed");
    expect(ran.value.small_model_passes).toEqual({
      model: "haiku",
      passed: 1,
      runs: 1,
    });
    expect("small_model_passes" in none.value).toBe(false);
  });
});
