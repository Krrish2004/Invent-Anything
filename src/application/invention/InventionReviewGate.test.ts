import { describe, expect, it, vi } from "vitest";
import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../../domain/analysisErrorCore.js";
import { isDecisionFault } from "../../domain/invention/inventionDecisionFault.js";
import {
  reviewRecord,
  type LeafReview,
} from "../../domain/invention/inventionLeafReview.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import {
  blockedMessage,
  type LensFinding,
} from "../../domain/invention/inventionReview.js";
import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import { err, ok } from "../../domain/result.js";
import type { AgentContext } from "./InventionAgentRun.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import {
  leafReviews,
  withLeafReview,
  type LeafReviews,
} from "./InventionReviewGate.js";
import type { PanelReview, reviewLeaf } from "./InventionReviewPanel.js";
import { WorkspaceQueue } from "./InventionServiceSupport.js";

const WS = "/work/space";
const OP = "test_operation";
const TARGET = { workspace: WS, node_id: "1.1" };
const LENSES = ["contract", "coverage"];
const COMMAND = ["node", "--test", "src/count.test.ts"];
const CANCELLED =
  "The call was cancelled during the review, so the build was not recorded.";
const TIMED_OUT = "Lens interfaces: The agent timed out.";
const EXITED = "Lens contract: The agent exited with 2.";
/** A reviewer block as the config file adapter hands it on: parsed, with every default filled. */
const REVIEWER = {
  command: ["reviewer"],
  lenses: LENSES,
  concurrency: 1,
  timeout_ms: 1000,
  completeness: true,
};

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
const NODES = [
  node("1", { kind: "split", glue: "join the parts" }),
  node("1.1", {
    kind: "buildable",
    interface: "count(text): number",
    approach: "split on line breaks",
    test_plan: "empty text gives 0",
    estimated_loc: 5,
    depends_on: [],
    files: ["src/count.ts"],
  }),
  node("1.2", {
    kind: "buildable",
    interface: "pad(text, width): string",
    approach: "use the package",
    test_plan: "its own tests",
    estimated_loc: 1,
    depends_on: [],
    existing: {
      source: {
        kind: "package",
        ecosystem: "npm",
        name: "left-pad",
        version: "1.3.0",
      },
    },
  }),
];
/** A root split over leaf 1.1, which a builder builds, and leaf 1.2, which is existing software. */
const LEDGER: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(NODES.map((n) => [n.node_id, n])),
};

const failure = (userMessage: string) =>
  err(new AnalysisInputError(OP, { userMessage }));

const finding = (
  severity: LensFinding["severity"],
  summary: string,
  lens = "contract",
): LensFinding => ({ lens, severity, summary, evidence: "quoted lines" });
const unexported = finding("blocker", "count is not exported.");
const untested = finding("blocker", "Empty text has no test.", "coverage");
const vague = finding("minor", "A test name is vague.", "coverage");

const cost = (usd: number): InventionSpend => ({
  usd,
  runs: 1,
  input_tokens: 10,
  output_tokens: 5,
});

const CLEAN: PanelReview = { lenses: LENSES, findings: [], notes: [] };
/** A round with two upheld blockers and a minor finding. */
const BLOCKED: PanelReview = {
  lenses: LENSES,
  findings: [unexported, untested, vague],
  notes: [],
};

/** The build a dispatch attempt submits for leaf 1.1, after its tests were resolved. */
const submitted = (
  over: Partial<SubmitInventionBuildInput> = {},
): SubmitInventionBuildInput => ({
  workspace: WS,
  node_id: "1.1",
  files: ["src/count.ts"],
  test_files: ["src/count.test.ts"],
  edited_files: [],
  require_red: false,
  timeout_ms: 300_000,
  ...over,
});

/**
 * A fake workspace that holds LEDGER and the given `.ia/config.json`. Its store keeps the agent
 * briefs written, by name; `scopes` lists the workspace, the name and the operation of each one,
 * and `calls` counts the config and ledger reads.
 */
const setup = (config: object = { reviewer: REVIEWER }) => {
  const briefs = new Map<string, string>();
  const scopes: string[] = [];
  const calls = { config: 0, read: 0 };
  const store = {
    read: async () => {
      calls.read += 1;
      return ok(LEDGER);
    },
    write: async () => ok(null),
    readConfig: async () => {
      calls.config += 1;
      return ok(config);
    },
    writeAgentBrief: async (
      ws: string,
      name: string,
      text: string,
      operation: string,
    ) => {
      scopes.push(`${ws} ${name} ${operation}`);
      briefs.set(name, text);
      return ok(`/briefs/${name}.md`);
    },
  } as unknown as AgentContext["store"];
  const probe = {} as unknown as AgentContext["probe"];
  const context: AgentContext = { store, probe, queue: new WorkspaceQueue() };
  return { context, briefs, scopes, calls };
};

/** The context with some store members replaced. */
const withStore = (context: AgentContext, over: object): AgentContext => ({
  ...context,
  store: { ...context.store, ...over } as unknown as AgentContext["store"],
});

/** A panel that answers with the given reviews, one per round, and with a clean review after them. */
const panelOf = (...rounds: PanelReview[]) => {
  const left = [...rounds];
  return vi.fn<typeof reviewLeaf>(async () => left.shift() ?? CLEAN);
};

/** The tracker of leaf 1.1 under the given panel; a leaf that gets none fails the test. */
const trackerOf = async (
  context: AgentContext,
  review: typeof reviewLeaf,
  signal?: AbortSignal,
): Promise<LeafReviews> => {
  const { reviews } = await leafReviews(context, TARGET, signal, review);
  if (reviews === undefined) throw new Error("Leaf 1.1 got no tracker.");
  return reviews;
};

describe("leafReviews without a review", () => {
  it("gives nothing for a workspace without a reviewer block", async () => {
    const { context, calls } = setup({});
    expect(await leafReviews(context, TARGET)).toEqual({});
    expect(calls).toEqual({ config: 1, read: 0 });
  });

  it("gives nothing, and reads no config, when the store cannot write agent briefs", async () => {
    const { context, calls } = setup();
    const bare = withStore(context, { writeAgentBrief: undefined });
    expect(await leafReviews(bare, TARGET)).toEqual({});
    expect(calls).toEqual({ config: 0, read: 0 });
  });

  it("gives nothing for a store that reads no config or whose config read fails", async () => {
    const { context } = setup();
    const blind = withStore(context, { readConfig: undefined });
    expect(await leafReviews(blind, TARGET)).toEqual({});
    const broken = withStore(context, {
      readConfig: async () => failure("bad config"),
    });
    expect(await leafReviews(broken, TARGET)).toEqual({});
  });

  it("gives nothing for a block that is no valid reviewer", async () => {
    const neither = setup({ reviewer: { lenses: LENSES } });
    expect(await leafReviews(neither.context, TARGET)).toEqual({});
    const word = setup({ reviewer: "claude" });
    expect(await leafReviews(word.context, TARGET)).toEqual({});
    expect(word.calls.read).toBe(0);
  });

  it("gives nothing when the ledger cannot be loaded", async () => {
    const { context } = setup();
    const gone = async () => failure("disk gone");
    const lost = withStore(context, { read: gone });
    expect(await leafReviews(lost, TARGET)).toEqual({});
    const blank = withStore(context, { read: async () => ok(null) });
    expect(await leafReviews(blank, TARGET)).toEqual({});
  });

  it("gives nothing for existing software, a split and a node the ledger does not hold", async () => {
    const { context } = setup();
    for (const node_id of ["1.2", "1", "1.1.1", "constructor"]) {
      const target = { workspace: WS, node_id };
      expect(await leafReviews(context, target)).toEqual({});
    }
  });

  it("gives nothing for a leaf the reviewer's filters leave out", async () => {
    const filters = [{ min_loc: 6 }, { max_depth: 0 }, { lenses: [] }];
    for (const filter of filters) {
      const { context } = setup({ reviewer: { ...REVIEWER, ...filter } });
      expect(await leafReviews(context, TARGET)).toEqual({});
    }
    const wide = { ...REVIEWER, min_loc: 5, max_depth: 1 };
    const inside = setup({ reviewer: wide });
    const { reviews } = await leafReviews(inside.context, TARGET);
    expect(reviews).toBeDefined();
  });
});

describe("leafReviews with a reviewer", () => {
  it("gives a tracker that has run no review yet", async () => {
    const { context, calls } = setup();
    const review = panelOf();
    const reviews = await trackerOf(context, review);
    expect(reviews.result()).toBeUndefined();
    expect(review).not.toHaveBeenCalled();
    expect(calls).toEqual({ config: 1, read: 1 });
  });

  it("fills the defaults of a block the store did not parse", async () => {
    const { context } = setup({ reviewer: { command: ["reviewer"] } });
    const review = panelOf();
    const reviews = await trackerOf(context, review);
    await reviews.gate({ last: false })(submitted());
    expect(review.mock.calls[0]?.[1]).toEqual({
      command: ["reviewer"],
      lenses: ["contract", "interfaces", "coverage"],
      concurrency: 1,
      timeout_ms: 600_000,
      completeness: true,
    });
  });

  it("gives the panel the files with the edited ones, the test files, the test command and the signal", async () => {
    const { context } = setup();
    const { signal } = new AbortController();
    const review = panelOf();
    const reviews = await trackerOf(context, review, signal);
    const build = submitted({
      edited_files: ["src/index.ts"],
      test_command: COMMAND,
    });
    await reviews.gate({ last: false })(build);
    expect(review).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledWith(
      context,
      REVIEWER,
      {
        workspace: WS,
        node_id: "1.1",
        files: ["src/count.ts", "src/index.ts"],
        testFiles: ["src/count.test.ts"],
        testCommand: COMMAND,
      },
      signal,
    );
    expect(review.mock.calls[0]?.[2]).not.toHaveProperty("previous");
  });

  it("gives an empty test command when the submission resolved none", async () => {
    const review = panelOf();
    const reviews = await trackerOf(setup().context, review);
    await reviews.gate({ last: false })(submitted());
    expect(review.mock.calls[0]?.[2].testCommand).toEqual([]);
  });
});

describe("the gate of a leaf", () => {
  it("lets a clean build through: one round, none blocked", async () => {
    const reviews = await trackerOf(setup().context, panelOf(CLEAN));
    expect(await reviews.gate({ last: false })(submitted())).toBeNull();
    const result = reviews.result();
    expect(result).toEqual({
      rounds: 1,
      blocked: 0,
      lenses: LENSES,
      findings: [],
    });
    expect(result !== undefined && "spend" in result).toBe(false);
    expect(result !== undefined && "notes" in result).toBe(false);
  });

  it("lets a build with findings but no blocker through", async () => {
    const noted: PanelReview = { ...CLEAN, findings: [vague] };
    const reviews = await trackerOf(setup().context, panelOf(noted));
    expect(await reviews.gate({ last: false })(submitted())).toBeNull();
    expect(reviews.result()).toMatchObject({ blocked: 0, findings: [vague] });
  });

  it("refuses a blocked build while attempts are left, with the blockers as the message", async () => {
    const reviews = await trackerOf(setup().context, panelOf(BLOCKED));
    const refused = await reviews.gate({ last: false })(submitted());
    expect(refused).toBeInstanceOf(AnalysisInputError);
    expect(refused).toMatchObject({
      operation: "submit_invention_build",
      userMessage: blockedMessage([unexported, untested]),
      conformsToInputContract: true,
    });
    // Another attempt can fix a blocker, so the refusal must not stop the attempts as a decision fault does.
    expect(refused !== null && isDecisionFault(refused)).toBe(false);
    expect(reviews.result()).toEqual({
      rounds: 1,
      blocked: 1,
      lenses: LENSES,
      findings: [unexported, untested, vague],
    });
  });

  it("hands the blockers of a round to the next round only", async () => {
    const review = panelOf(BLOCKED, CLEAN, CLEAN);
    const reviews = await trackerOf(setup().context, review);
    const gate = reviews.gate({ last: false });
    expect(await gate(submitted())).not.toBeNull();
    expect(await gate(submitted())).toBeNull();
    expect(await gate(submitted())).toBeNull();
    const [first, second, third] = review.mock.calls.map((call) => call[2]);
    expect(first).not.toHaveProperty("previous");
    expect(second?.previous).toEqual([unexported, untested]);
    expect(third).not.toHaveProperty("previous");
    expect(reviews.result()).toMatchObject({
      rounds: 3,
      blocked: 1,
      findings: [],
    });
  });

  it("records a blocked build on the last attempt and keeps the blockers in the findings", async () => {
    const reviews = await trackerOf(setup().context, panelOf(BLOCKED));
    expect(await reviews.gate({ last: true })(submitted())).toBeNull();
    expect(reviews.result()).toEqual({
      rounds: 1,
      blocked: 0,
      lenses: LENSES,
      findings: [unexported, untested, vague],
    });
  });

  it("adds up the spend and the notes of the rounds and keeps the findings of the last one", async () => {
    const first: PanelReview = {
      ...BLOCKED,
      spend: cost(0.5),
      notes: [TIMED_OUT],
    };
    const second: PanelReview = {
      lenses: ["coverage"],
      findings: [vague, unexported],
      spend: cost(0.25),
      notes: [EXITED],
    };
    const reviews = await trackerOf(setup().context, panelOf(first, second));
    await reviews.gate({ last: false })(submitted());
    await reviews.gate({ last: true })(submitted());
    expect(reviews.result()).toEqual({
      rounds: 2,
      blocked: 1,
      lenses: ["coverage"],
      // The most severe first, whatever order the panel gave.
      findings: [unexported, vague],
      spend: { usd: 0.75, runs: 2, input_tokens: 20, output_tokens: 10 },
      notes: [TIMED_OUT, EXITED],
    });
  });
});

describe("the gate of a cancelled call", () => {
  it("refuses the build and runs no review when the call was cancelled before the review", async () => {
    const controller = new AbortController();
    const { context } = setup();
    const review = panelOf();
    const reviews = await trackerOf(context, review, controller.signal);
    controller.abort();
    const refused = await reviews.gate({ last: true })(submitted());
    expect(refused).toBeInstanceOf(AnalysisCancelledError);
    expect(refused).toMatchObject({ userMessage: CANCELLED });
    expect(review).not.toHaveBeenCalled();
    expect(reviews.result()).toBeUndefined();
  });

  it("does not send a build back on blockers of a review that was cancelled", async () => {
    const controller = new AbortController();
    const { context } = setup();
    const review = vi.fn<typeof reviewLeaf>(async () => {
      controller.abort();
      return { ...BLOCKED, spend: cost(0.5) };
    });
    const reviews = await trackerOf(context, review, controller.signal);
    const refused = await reviews.gate({ last: false })(submitted());
    expect(refused).toBeInstanceOf(AnalysisCancelledError);
    expect(refused).toMatchObject({ userMessage: CANCELLED });
    // The round and what it cost are kept; it is not a round that sent the build back.
    expect(reviews.result()).toMatchObject({
      rounds: 1,
      blocked: 0,
      spend: cost(0.5),
    });
  });

  it("does not record a build whose review was cancelled, on the last attempt either", async () => {
    const controller = new AbortController();
    const { context } = setup();
    const review = vi.fn<typeof reviewLeaf>(async () => {
      controller.abort();
      return { lenses: [], findings: [], notes: ["Lens contract: cancelled"] };
    });
    const reviews = await trackerOf(context, review, controller.signal);
    const refused = await reviews.gate({ last: true })(submitted());
    expect(refused).toBeInstanceOf(AnalysisCancelledError);
  });
});

describe("withLeafReview", () => {
  const REVIEW: LeafReview = {
    rounds: 2,
    blocked: 1,
    lenses: LENSES,
    findings: [vague],
    notes: [TIMED_OUT],
  };
  const passed: LeafOutcome = { node_id: "1.1", attempts: 2, passed: true };
  const failed: LeafOutcome = {
    node_id: "1.1",
    attempts: 2,
    passed: false,
    reason: "Build failed its tests:\nboom",
  };
  /** A tracker whose rounds gave `result`. */
  const reviewsOf = (result: LeafReview | undefined): LeafReviews => ({
    gate: () => async () => null,
    result: () => result,
  });
  const job = { workspace: WS, reviews: reviewsOf(REVIEW) };
  const unwritten = (reason: string): LeafReview => ({
    ...REVIEW,
    notes: [TIMED_OUT, `The review record could not be written: ${reason}`],
  });

  it("leaves an outcome as it is without a tracker, or with a tracker that ran no round", async () => {
    const { context, briefs } = setup();
    const bare = await withLeafReview(context, { workspace: WS }, passed);
    expect(bare).toBe(passed);
    const idle = { workspace: WS, reviews: reviewsOf(undefined) };
    expect(await withLeafReview(context, idle, passed)).toBe(passed);
    expect(briefs.size).toBe(0);
  });

  it("adds the review to a passed outcome and writes its record beside the briefs", async () => {
    const { context, briefs, scopes } = setup();
    const outcome: LeafOutcome = await withLeafReview(context, job, passed);
    expect(outcome).toEqual({ ...passed, review: REVIEW });
    expect(scopes).toEqual([`${WS} review-1.1 dispatch_invention`]);
    expect(briefs.get("review-1.1")).toBe(reviewRecord("1.1", REVIEW));
  });

  it("adds the review to a failed outcome and writes no record", async () => {
    const { context, briefs } = setup();
    const outcome = await withLeafReview(context, job, failed);
    expect(outcome).toEqual({ ...failed, review: REVIEW });
    expect(briefs.size).toBe(0);
  });

  it("notes a record that could not be written, on one line, and returns no error", async () => {
    const { context } = setup();
    const full = withStore(context, {
      writeAgentBrief: async () => failure("disk\nfull"),
    });
    const outcome = await withLeafReview(full, job, passed);
    expect(outcome).toEqual({ ...passed, review: unwritten("disk full") });
  });

  it("notes a store that rejects, and a store that cannot write agent briefs", async () => {
    const { context } = setup();
    const broken = withStore(context, {
      writeAgentBrief: async () => {
        throw new Error("the store broke");
      },
    });
    const thrown = await withLeafReview(broken, job, passed);
    expect(thrown.review).toEqual(unwritten("the store broke"));
    const bare = withStore(context, { writeAgentBrief: undefined });
    const missing = await withLeafReview(bare, job, passed);
    expect(missing.review).toEqual(
      unwritten("This store cannot write agent briefs."),
    );
  });

  it("carries a leaf from its tracker to its outcome: sent back once, then recorded", async () => {
    const { context, briefs } = setup();
    const reviews = await trackerOf(context, panelOf(BLOCKED, CLEAN));
    expect(await reviews.gate({ last: false })(submitted())).not.toBeNull();
    expect(await reviews.gate({ last: true })(submitted())).toBeNull();
    const tracked = { workspace: WS, reviews };
    const outcome = await withLeafReview(context, tracked, passed);
    expect(outcome.review).toEqual({
      rounds: 2,
      blocked: 1,
      lenses: LENSES,
      findings: [],
    });
    expect(briefs.get("review-1.1")).toContain("- rounds: 2");
  });
});
