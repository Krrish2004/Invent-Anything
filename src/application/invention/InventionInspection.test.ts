import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { inventionBrief } from "../../domain/invention/inventionBrief.js";
import { inventionDiagram } from "../../domain/invention/inventionDiagram.js";
import type { InventionEvent } from "../../domain/invention/inventionEvents.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { inventionResultSchema } from "../../domain/invention/inventionResults.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  inspectInventionLedger,
  type InspectInventionRequest,
} from "./InventionInspection.js";

const digest = (character: string) => character.repeat(64);
const workspace = "/w";

const builtChild = (id: string): InventionNode => ({
  node_id: id,
  title: `Node ${id}`,
  goal: "goal",
  knowledge: null,
  decision: null,
  build: {
    build_id: 1,
    passed: true,
    attempts: 1,
    files: [{ path: `${id}.ts`, sha256: digest("a"), loc: 1 }],
    test_files: [],
    loc: 1,
    test_command: ["true"],
    exit_code: 0,
    duration_ms: 1,
    upstream_build_ids: [],
  },
});

const fresh = startInvention("demo", "make a thing");
const root = fresh.nodes["1"] as InventionNode;
const ledger: InventionLedger = {
  ...fresh,
  nodes: { "1": root, "1.1": builtChild("1.1"), "1.1.1": builtChild("1.1.1") },
};

const decided: InventionLedger = {
  ...ledger,
  nodes: {
    ...ledger.nodes,
    "1.1": {
      ...builtChild("1.1"),
      decision: {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: 5,
        depends_on: [],
      },
    },
  },
};

const event = (
  revision: number,
  command: InventionEvent["command"],
): InventionEvent => ({
  revision,
  at: "2026-01-01T00:00:00Z",
  operation: `op${revision}`,
  command,
});
const events: readonly InventionEvent[] = [
  event(1, { kind: "start", name: "demo", goal: "make a thing" }),
  event(2, {
    kind: "decide",
    node_id: "1.1",
    decision: { kind: "blocked", constraint: "c", unblock_condition: null },
  } as unknown as InventionEvent["command"]),
  event(3, {
    kind: "record_build",
    node_id: "1.1",
    outcome: {
      passed: true,
      files: [],
      test_files: [],
      test_command: ["true"],
      exit_code: 0,
      duration_ms: 1,
    },
  }),
];

const probeWith = (shaOnDisk: string) =>
  ({
    measure: vi.fn(async (_workspace: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: shaOnDisk, loc: 1 }))),
    ),
    runTest: vi.fn(async () => err(new AnalysisInputError("unused"))),
  }) satisfies InventionBuildProbe;

const request = (
  overrides: Partial<InspectInventionRequest> = {},
): InspectInventionRequest => ({
  workspace,
  view: "summary",
  verify_files: false,
  limit: 50,
  ...overrides,
});

const inspect = async (overrides: Partial<InspectInventionRequest> = {}) =>
  inspectInventionLedger(probeWith(digest("a")), ledger, request(overrides));

const valueOf = async (overrides: Partial<InspectInventionRequest> = {}) => {
  const result = await inspect(overrides);
  if (!result.ok) throw new Error("expected ok");
  expect(inventionResultSchema.safeParse(result.value).success).toBe(true);
  return result.value;
};

describe("inspectInventionLedger", () => {
  it("summary adds no rows, detail or modified_nodes", async () => {
    const value = await valueOf();
    expect(value.name).toBe("demo");
    expect(Object.keys(value)).not.toEqual(
      expect.arrayContaining(["rows", "detail", "modified_nodes"]),
    );
  });

  it("tree lists every node, or only a subtree", async () => {
    expect(
      (await valueOf({ view: "tree" })).rows?.map((r) => r.node_id),
    ).toEqual(["1", "1.1", "1.1.1"]);
    const sub = await valueOf({ view: "tree", node_id: "1.1" });
    expect(sub.rows?.map((r) => r.node_id)).toEqual(["1.1", "1.1.1"]);
  });

  it("tree with an unknown node_id is unknown_node", async () => {
    const result = await inspect({ view: "tree", node_id: "1.2" });
    expect(!result.ok && result.error).toMatchObject({
      rule: "unknown_node",
      node_id: "1.2",
    });
  });

  it("node adds detail for the node", async () => {
    const value = await valueOf({ view: "node", node_id: "1.1" });
    expect(value.detail?.node.node_id).toBe("1.1");
    expect(value).not.toHaveProperty("rows");
  });

  it("node without node_id is an input error on node_id", async () => {
    const result = await inspect({ view: "node" });
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(
      !result.ok && (result.error as AnalysisInputError).issues,
    ).toMatchObject([{ path: ["node_id"], reason: "missing_argument" }]);
  });

  it("node with an unknown node_id is unknown_node", async () => {
    const result = await inspect({ view: "node", node_id: "9" });
    expect(!result.ok && result.error).toMatchObject({ rule: "unknown_node" });
  });

  it("verify_files reports nodes whose digest changed, and is absent otherwise", async () => {
    const changed = await inspectInventionLedger(
      probeWith(digest("f")),
      ledger,
      request({ verify_files: true }),
    );
    expect(changed.ok && changed.value.modified_nodes).toEqual([
      "1.1.1",
      "1.1",
    ]);
    const clean = await valueOf({ verify_files: true });
    expect(clean.modified_nodes).toEqual([]);
    expect(await valueOf()).not.toHaveProperty("modified_nodes");
  });

  it("does not touch the probe without verify_files", async () => {
    const probe = probeWith(digest("a"));
    await inspectInventionLedger(probe, ledger, request({ view: "tree" }));
    expect(probe.measure).not.toHaveBeenCalled();
  });

  it("brief adds the brief for a decided node", async () => {
    const result = await inspectInventionLedger(
      probeWith(digest("a")),
      decided,
      request({ view: "brief", node_id: "1.1" }),
    );
    const expected = inventionBrief(
      decided,
      inventionStatuses(decided),
      "1.1",
      workspace,
    );
    expect(expected.ok).toBe(true);
    expect(result.ok && result.value.brief).toBe(expected.ok && expected.value);
    expect(
      result.ok && inventionResultSchema.safeParse(result.value).success,
    ).toBe(true);
  });

  it("brief without node_id is an input error on node_id", async () => {
    const result = await inspect({ view: "brief" });
    expect(
      !result.ok && (result.error as AnalysisInputError).issues,
    ).toMatchObject([{ path: ["node_id"], reason: "missing_argument" }]);
  });

  it("brief passes a violation through", async () => {
    const result = await inspect({ view: "brief", node_id: "1.1" });
    expect(!result.ok && result.error).toMatchObject({ rule: "not_decided" });
    const unknown = await inspect({ view: "brief", node_id: "9" });
    expect(!unknown.ok && unknown.error).toMatchObject({
      rule: "unknown_node",
    });
  });

  it("diagram adds the tree diagram", async () => {
    const value = await valueOf({ view: "diagram" });
    expect(value.diagram).toBe(
      inventionDiagram(ledger, inventionStatuses(ledger)),
    );
    expect(value).not.toHaveProperty("rows");
  });

  it("history maps the last limit events, null node_id for start", async () => {
    const all = await inspectInventionLedger(
      probeWith(digest("a")),
      ledger,
      request({ view: "history" }),
      events,
    );
    expect(all.ok && all.value.events).toEqual([
      { revision: 1, at: events[0]?.at, operation: "op1", node_id: null },
      { revision: 2, at: events[1]?.at, operation: "op2", node_id: "1.1" },
      { revision: 3, at: events[2]?.at, operation: "op3", node_id: "1.1" },
    ]);
    const last = await inspectInventionLedger(
      probeWith(digest("a")),
      ledger,
      request({ view: "history", limit: 1 }),
      events,
    );
    expect(last.ok && last.value.events?.map((e) => e.revision)).toEqual([3]);
    expect(last.ok && inventionResultSchema.safeParse(last.value).success).toBe(
      true,
    );
  });

  it("history without events returns an empty events array", async () => {
    expect((await valueOf({ view: "history" })).events).toEqual([]);
  });
});

describe("inspectInventionLedger planning views", () => {
  it("waves returns the build schedule and unschedulable nodes", async () => {
    const value = await valueOf({ view: "waves" });
    expect(value.waves).toBeDefined();
    expect(value.unschedulable).toBeDefined();
    const pending = await inspectInventionLedger(
      probeWith(digest("a")),
      {
        ...decided,
        nodes: {
          ...decided.nodes,
          "1.1": { ...decided.nodes["1.1"]!, build: null },
        },
      },
      request({ view: "waves" }),
    );
    expect(pending.ok && pending.value.waves?.[0]?.node_ids).toEqual(["1.1"]);
  });

  it("report returns Markdown, with a history section only given events", async () => {
    const plain = await valueOf({ view: "report" });
    expect(plain.report).toContain("# demo");
    expect(plain.report).not.toContain("## History");
    const withLog = await inspectInventionLedger(
      probeWith(digest("a")),
      ledger,
      request({ view: "report" }),
      events,
    );
    expect(withLog.ok && withLog.value.report).toContain("## History");
  });

  it("plan returns the tree and a section per node as Markdown", async () => {
    const value = await valueOf({ view: "plan" });
    expect(value.plan).toContain("# demo plan");
    expect(value.plan).toContain("## Tree");
    expect(value.plan).toContain("## Nodes");
  });

  it("claims returns only the live claims at the injected time", async () => {
    const claim = (node_id: string, expires_at: string) => ({
      node_id,
      agent: "a",
      claimed_at: "2026-01-01T00:00:00Z",
      expires_at,
    });
    const result = await inspectInventionLedger(
      probeWith(digest("a")),
      ledger,
      request({ view: "claims" }),
      undefined,
      {
        claims: [
          claim("1.1", "2026-01-01T02:00:00Z"),
          claim("1.1.1", "2026-01-01T00:30:00Z"),
        ],
        now: () => new Date("2026-01-01T01:00:00Z"),
      },
    );
    expect(result.ok && result.value.claims?.map((c) => c.node_id)).toEqual([
      "1.1",
    ]);
    expect((await valueOf({ view: "claims" })).claims).toEqual([]);
  });
});

describe("inspectInventionLedger stale and ratios", () => {
  it("verify_files marks a changed node stale and ready to build", async () => {
    const known = {
      what_it_is: "x",
      what_it_does: "y",
      sources: [{ basis: "observed" as const, reference: "r" }],
    };
    const decided = {
      ...ledger,
      nodes: {
        "1": {
          ...(ledger.nodes["1"] as InventionNode),
          knowledge: known,
          decision: {
            kind: "buildable" as const,
            interface: "i",
            approach: "a",
            test_plan: "t",
            estimated_loc: 5,
            depends_on: ["1.1"],
          },
        },
        "1.1": {
          ...(ledger.nodes["1.1"] as InventionNode),
          knowledge: known,
          decision: {
            kind: "buildable" as const,
            interface: "i",
            approach: "a",
            test_plan: "t",
            estimated_loc: 5,
            depends_on: [],
          },
        },
      },
    };
    const stale = await inspectInventionLedger(
      probeWith(digest("f")),
      decided,
      request({ verify_files: true }),
    );
    if (!stale.ok) throw new Error("expected ok");
    expect(stale.value.modified_nodes).toContain("1.1");
    expect(stale.value.progress.stale).toBeGreaterThan(0);
    expect(stale.value.ready_to_build).toContain("1.1");
    const fresh = await inspectInventionLedger(
      probeWith(digest("a")),
      decided,
      request({ verify_files: true }),
    );
    expect(fresh.ok && fresh.value.progress.stale).toBeUndefined();
    expect(fresh.ok && fresh.value.ready_to_build).not.toContain("1.1");
  });

  it("progress always carries estimate_ratios", async () => {
    const summary = await valueOf();
    expect(summary.progress.estimate_ratios).toMatchObject({
      by_language: expect.any(Object),
      by_area: expect.any(Object),
    });
  });

  it("impact view lists changed files and the nodes that own them", async () => {
    const probe = {
      ...probeWith(digest("a")),
      changedSince: vi.fn(async () => ok(["1.1.ts"])),
    };
    const result = await inspectInventionLedger(
      probe,
      ledger,
      request({ view: "impact", since: "main" }),
    );
    if (!result.ok) throw new Error("expected ok");
    expect(inventionResultSchema.safeParse(result.value).success).toBe(true);
    expect(result.value.impact?.files).toEqual(["1.1.ts"]);
    expect(result.value.impact?.changed).toEqual(["1.1"]);
  });

  it("impact view without since is an input error on since", async () => {
    const result = await inspect({ view: "impact" });
    if (result.ok) throw new Error("expected an error");
    expect(result.error).toBeInstanceOf(AnalysisInputError);
  });
});
