import { describe, expect, it } from "vitest";
import { z } from "zod";
import { hardenedLeafSchema } from "./inventionHardenRounds.js";
import { repairedNodeSchema } from "./inventionRepairRequests.js";
import {
  type InventionVerdict,
  inventionBuildReportSchema,
  inventionCatalogSearchResultSchema,
  inventionProposedNodeSchema,
  type InventionProposedNode,
  inventionResultSchema,
  inventionRowSchema,
  inventionTestRunSchema,
} from "./inventionResults.js";

const row = {
  node_id: "1",
  title: "Root",
  kind: "buildable",
  status: "ready_to_build",
  loc: null,
};
const progress = {
  nodes: 3,
  leaves: 2,
  max_depth: 1,
  needs_knowledge: 0,
  needs_decision: 0,
  needs_resolution: 0,
  blocked: 0,
  waiting: 1,
  ready_to_build: 2,
  complete: 0,
  estimated_loc: 80,
  built_loc: 0,
  estimate_ratio: null,
};
const next = {
  action: "build",
  node_id: "1.1",
  title: "Leaf",
  goal: "Do it",
  guidance: "Write it",
};
const required = {
  name: "demo",
  revision: 4,
  phase: "building",
  progress,
  next,
  ready_to_build: ["1.1", "1.2"],
};
const testRun = {
  exit_code: 0,
  duration_ms: 12,
  timed_out: false,
  output_tail: "ok",
};
const node = {
  node_id: "1",
  title: "Root",
  goal: "Goal",
  knowledge: null,
  decision: null,
  build: null,
};

const verdict: InventionVerdict = {
  kind: "bounded",
  constraints: ["1.1 x: law"],
  remaining_estimated_loc: 10,
};
const proposed: InventionProposedNode = {
  node_id: "1.1",
  title: "Leaf",
  goal: "Do it",
  kind: "buildable",
  file: "a.ts",
  estimated_loc: 20,
  glue: "g",
};

describe("inventionResultSchema", () => {
  it("parses a result carrying every optional member", () => {
    const full = {
      ...required,
      node: row,
      build: { ...testRun, passed: true, loc: 50 },
      rows: [row],
      detail: { node, parent_glue: null, upstream: [row] },
      modified_nodes: ["1"],
      verdict,
      advice: ["split it"],
      brief: "# Brief",
      diagram: "flowchart TD",
      events: [{ revision: 1, at: "t", operation: "start", node_id: null }],
      proposal: [proposed],
    };
    expect(inventionResultSchema.parse(full)).toEqual(full);
  });

  it("parses a result without optional members", () => {
    expect(inventionResultSchema.parse(required)).toEqual(required);
  });

  it("preserves strict harden and repair stall rows and their spend", () => {
    const spend = { usd: 0.25, runs: 1, input_tokens: 8, output_tokens: 3 };
    const stalled = {
      class: "provider_limit",
      retry_at: "2100-01-01T00:00:00Z",
    };
    const run = { node_id: "1.1", attempts: 0, spend, stalled };
    const harden = {
      rounds: [],
      stopped: "not_started",
      survivors: [],
      leaves: [{ ...run, strengthened: false }],
    };
    const repair = {
      stopped: "not_started",
      skipped: [],
      nodes: [{ ...run, repaired: false }],
    };
    const result = { ...required, harden, repair };
    expect(inventionResultSchema.parse(result)).toEqual(result);
    const legacy = { node_id: run.node_id, attempts: run.attempts };
    const oldResult = {
      ...required,
      harden: { ...harden, leaves: [{ ...legacy, strengthened: false }] },
      repair: { ...repair, nodes: [{ ...legacy, repaired: false }] },
    };
    expect(inventionResultSchema.parse(oldResult)).toEqual(oldResult);
  });

  it("publishes optional strict stall marks in harden and repair row JSON schemas", () => {
    const mark = {
      additionalProperties: false,
      required: ["class"],
      properties: {
        class: {
          enum: expect.arrayContaining(["provider_limit", "host_short"]),
        },
        retry_at: { format: "date-time" },
      },
    };
    const rows = [
      { schema: hardenedLeafSchema, outcome: { strengthened: false } },
      { schema: repairedNodeSchema, outcome: { repaired: false } },
    ];
    for (const { schema, outcome } of rows) {
      const json = z.toJSONSchema(schema);
      expect(json.properties?.stalled).toMatchObject(mark);
      expect(json.required).not.toContain("stalled");
      const row = { node_id: "1.1", attempts: 0, ...outcome };
      for (const stalled of [
        { class: "unknown" },
        { class: "host_short", retry_at: "tomorrow" },
        { class: "provider_error", detail: "unexpected field" },
      ]) {
        expect(schema.safeParse({ ...row, stalled }).success).toBe(false);
      }
    }
  });

  it("refuses an unknown status, an unknown key and a negative count", () => {
    const badRow = { ...row, status: "mystery" };
    expect(
      inventionResultSchema.safeParse({ ...required, node: badRow }).success,
    ).toBe(false);
    expect(
      inventionResultSchema.safeParse({ ...required, extra: 1 }).success,
    ).toBe(false);
    const negative = { ...required, progress: { ...progress, built_loc: -1 } };
    expect(inventionResultSchema.safeParse(negative).success).toBe(false);
  });

  it("accepts a numeric estimate ratio and refuses a negative one", () => {
    const ok = { ...required, progress: { ...progress, estimate_ratio: 1.5 } };
    expect(inventionResultSchema.safeParse(ok).success).toBe(true);
    const bad = { ...ok, progress: { ...progress, estimate_ratio: -1 } };
    expect(inventionResultSchema.safeParse(bad).success).toBe(false);
  });

  it("refuses a result missing the new progress fields", () => {
    const { estimate_ratio: _r, ...old } = progress;
    expect(
      inventionResultSchema.safeParse({ ...required, progress: old }).success,
    ).toBe(false);
  });

  it("refuses a malformed verdict", () => {
    const bad = { ...required, verdict: { ...verdict, kind: "nope" } };
    expect(inventionResultSchema.safeParse(bad).success).toBe(false);
  });

  it("converts to JSON Schema", () => {
    const schema = z.toJSONSchema(inventionResultSchema);
    expect(schema.type).toBe("object");
  });
});

const sha = "a".repeat(64);
const claim = {
  node_id: "1.1",
  agent: "b1",
  claimed_at: "2026-01-01T00:00:00Z",
  expires_at: "2026-01-01T00:30:00Z",
};
const entry = {
  entry_id: sha,
  invention: "demo",
  node_id: "1.1",
  title: "Leaf",
  goal: "Do it",
  interface: "f()",
  files: [{ path: "a.ts", sha256: sha, loc: 10 }],
  test_command: ["node", "t.js"],
  workspace: "/tmp/ws",
  published_at: "2026-01-01T00:00:00Z",
};

describe("inventionResultSchema v3 members", () => {
  it("parses gathered, waves, claims, report, catalog and build extras", () => {
    const full = {
      ...required,
      build: {
        ...testRun,
        passed: true,
        loc: 150,
        interface_id: 2,
        mutation: { mutants: 8, killed: 7 },
        spilled: true,
      },
      gathered: {
        bundle: "/tmp/b.json",
        draft: {
          what_it_is: "a",
          what_it_does: "b",
          how_it_works: "c",
          sources: [{ basis: "observed", reference: "ev-1" }],
        },
        gaps: ["why?"],
        records: 3,
      },
      waves: [{ wave: 1, node_ids: ["1.1"], estimated_loc: 20 }],
      unschedulable: ["1.2"],
      claim,
      claims: [claim],
      report: "# Report",
      catalog_matches: [entry],
      published: 1,
    };
    expect(inventionResultSchema.parse(full)).toEqual(full);
  });

  it("refuses malformed new members", () => {
    for (const bad of [
      { waves: [{ wave: 0.5, node_ids: [], estimated_loc: 1 }] },
      { claim: { ...claim, agent: undefined } },
      { gathered: { bundle: "b", gaps: [], records: 0 } },
      { published: -1 },
      {
        build: {
          ...testRun,
          passed: true,
          loc: 1,
          mutation: { mutants: 1, killed: 2 },
        },
      },
    ])
      expect(
        inventionResultSchema.safeParse({ ...required, ...bad }).success,
      ).toBe(false);
  });
});

describe("inventionCatalogSearchResultSchema", () => {
  it("needs only catalog_matches and refuses extras", () => {
    expect(
      inventionCatalogSearchResultSchema.parse({ catalog_matches: [entry] }),
    ).toEqual({ catalog_matches: [entry] });
    expect(inventionCatalogSearchResultSchema.safeParse({}).success).toBe(
      false,
    );
    expect(
      inventionCatalogSearchResultSchema.safeParse({
        catalog_matches: [],
        name: "x",
      }).success,
    ).toBe(false);
  });
});

describe("inventionProposedNodeSchema", () => {
  it("takes files and depends_on", () => {
    const node = {
      node_id: "1.1",
      title: "t",
      goal: "g",
      kind: "buildable",
      files: ["a.ts", "b.ts"],
      depends_on: ["1.2"],
    };
    expect(inventionProposedNodeSchema.parse(node)).toEqual(node);
    expect(
      inventionProposedNodeSchema.safeParse({ ...node, files: [1] }).success,
    ).toBe(false);
  });

  it("parses minimal and full nodes, refuses an unknown kind", () => {
    const minimal = { node_id: "1", title: "t", goal: "g", kind: "split" };
    expect(inventionProposedNodeSchema.parse(minimal)).toEqual(minimal);
    expect(inventionProposedNodeSchema.parse(proposed)).toEqual(proposed);
    expect(
      inventionProposedNodeSchema.safeParse({ ...minimal, kind: "x" }).success,
    ).toBe(false);
  });
});

describe("row and test run schemas", () => {
  it("accepts a null exit code and loc, refuses a negative duration", () => {
    expect(inventionRowSchema.safeParse(row).success).toBe(true);
    expect(
      inventionTestRunSchema.safeParse({ ...testRun, exit_code: null }).success,
    ).toBe(true);
    expect(
      inventionTestRunSchema.safeParse({ ...testRun, duration_ms: -1 }).success,
    ).toBe(false);
  });

  it("requires passed and loc on a build report", () => {
    expect(inventionBuildReportSchema.safeParse(testRun).success).toBe(false);
    const report = { ...testRun, passed: false, loc: 0 };
    expect(inventionBuildReportSchema.safeParse(report).success).toBe(true);
  });
});

describe("inventionResultSchema boundaries", () => {
  const gathered = (howItWorks: string) => ({
    bundle: "/tmp/b.json",
    draft: {
      what_it_is: "a",
      what_it_does: "b",
      how_it_works: howItWorks,
      sources: [{ basis: "observed", reference: "ev-1" }],
    },
    gaps: [],
    records: 0,
  });

  it("caps gathered how_it_works at exactly 4000 characters", () => {
    const parse = (text: string) =>
      inventionResultSchema.safeParse({
        ...required,
        gathered: gathered(text),
      }).success;
    expect(parse("x".repeat(4000))).toBe(true);
    expect(parse("x".repeat(4001))).toBe(false);
  });

  it("accepts an estimate ratio of exactly zero", () => {
    const zero = { ...required, progress: { ...progress, estimate_ratio: 0 } };
    expect(inventionResultSchema.safeParse(zero).success).toBe(true);
  });
});

describe("result bounds for routing by record and estimate ratios", () => {
  const parses = (extra: object) =>
    inventionResultSchema.safeParse({ ...required, ...extra }).success;

  it("bounds small_loc_used.limit at 1 and 120", () => {
    const used = (limit: number) => ({
      small_loc_used: { limit, reason: "r" },
    });
    expect([parses(used(1)), parses(used(0))]).toEqual([true, false]);
    expect([parses(used(120)), parses(used(121))]).toEqual([true, false]);
  });

  it("bounds small_depth_used.depth at 1 and 16", () => {
    const used = (depth: number) => ({
      small_depth_used: { depth, reason: "r" },
    });
    expect([parses(used(1)), parses(used(0))]).toEqual([true, false]);
    expect([parses(used(16)), parses(used(17))]).toEqual([true, false]);
  });

  it("accepts a zero estimate ratio by area and refuses a negative one", () => {
    const ratios = (by_area: Record<string, number>) => ({
      progress: {
        ...progress,
        estimate_ratios: { overall: null, by_language: {}, by_area },
      },
    });
    expect([parses(ratios({ src: 0 })), parses(ratios({ src: -1 }))]).toEqual([
      true,
      false,
    ]);
  });
});
