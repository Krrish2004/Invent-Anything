import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  failingNodes,
  repairInventionInputSchema,
  type RepairInventionInput,
} from "./inventionRepairRequests.js";
import {
  built,
  decide,
  know,
  run,
  split,
  unit,
} from "./inventionSuspects.fixture.js";

// The result schemas and repairLimitations are tested in inventionRepairRequestsResult.test.ts.

const workspace = "/work/space";
const parse = (extra: object = {}): RepairInventionInput =>
  repairInventionInputSchema.parse({ workspace, ...extra });
const accepts = (extra: object): boolean =>
  repairInventionInputSchema.safeParse({ workspace, ...extra }).success;

describe("repairInventionInputSchema", () => {
  it("defaults to a preview of three nodes, two runs each, eight suspects and the red check", () => {
    expect(parse()).toStrictEqual({
      workspace,
      defects: false,
      apply: false,
      limit: 3,
      max_repairs: 2,
      max_suspects: 8,
      require_red: true,
      timeout_ms: 300_000,
    });
  });

  it("bounds node_ids to 1..32 ids and suspects to 1..64 ids", () => {
    const ids = (n: number) => Array.from({ length: n }, () => "1.2");
    expect(accepts({ node_ids: ids(32) })).toBe(true);
    expect(accepts({ node_ids: ids(33) })).toBe(false);
    expect(accepts({ node_ids: [] })).toBe(false);
    expect(accepts({ node_ids: ["2"] })).toBe(false);
    expect(accepts({ suspects: ids(64) })).toBe(true);
    expect(accepts({ suspects: ids(65) })).toBe(false);
    expect(accepts({ suspects: [] })).toBe(false);
    expect(accepts({ suspects: ["1.3"] })).toBe(false);
  });

  it("bounds limit to 1..20, max_repairs to 1..4 and max_suspects to 1..24", () => {
    expect(accepts({ limit: 1 })).toBe(true);
    expect(accepts({ limit: 20 })).toBe(true);
    expect(accepts({ limit: 0 })).toBe(false);
    expect(accepts({ limit: 21 })).toBe(false);
    expect(accepts({ limit: 1.5 })).toBe(false);
    expect(accepts({ max_repairs: 1 })).toBe(true);
    expect(accepts({ max_repairs: 4 })).toBe(true);
    expect(accepts({ max_repairs: 0 })).toBe(false);
    expect(accepts({ max_repairs: 5 })).toBe(false);
    expect(accepts({ max_suspects: 1 })).toBe(true);
    expect(accepts({ max_suspects: 24 })).toBe(true);
    expect(accepts({ max_suspects: 0 })).toBe(false);
    expect(accepts({ max_suspects: 25 })).toBe(false);
  });

  it("bounds timeout_ms to a second up to an hour and max_usd to above 0 and at most 10000", () => {
    expect(accepts({ timeout_ms: 1000 })).toBe(true);
    expect(accepts({ timeout_ms: 3_600_000 })).toBe(true);
    expect(accepts({ timeout_ms: 999 })).toBe(false);
    expect(accepts({ timeout_ms: 3_600_001 })).toBe(false);
    expect(accepts({ max_usd: 0.01 })).toBe(true);
    expect(accepts({ max_usd: 10_000 })).toBe(true);
    expect(accepts({ max_usd: 0 })).toBe(false);
    expect(accepts({ max_usd: 10_000.5 })).toBe(false);
  });

  it("takes a change of up to 4000 characters that holds text", () => {
    const change = "Add a length field to the queue.";
    expect(parse({ change }).change).toBe(change);
    expect(accepts({ change: "x".repeat(4000) })).toBe(true);
    expect(accepts({ change: "x".repeat(4001) })).toBe(false);
    expect(accepts({ change: "" })).toBe(false);
    expect(accepts({ change: " \n" })).toBe(false);
  });

  it("leaves the rule of a change order to the workflow", () => {
    expect(accepts({ change: "x" })).toBe(true);
    expect(accepts({ change: "x", node_ids: ["1", "1.2"] })).toBe(true);
  });

  it("keeps what the caller sets and refuses an unknown key and a missing workspace", () => {
    const set = {
      node_ids: ["1"],
      suspects: ["1.1", "1.2.1"],
      defects: true,
      apply: true,
      require_red: false,
      max_usd: 2,
    };
    expect(parse(set)).toMatchObject(set);
    expect(accepts({ repairs: 2 })).toBe(false);
    expect(accepts({ apply: "yes" })).toBe(false);
    expect(repairInventionInputSchema.safeParse({}).success).toBe(false);
  });

  it("describes every field and converts to a JSON schema", () => {
    const fields = Object.entries(repairInventionInputSchema.shape);
    expect(fields).toHaveLength(12);
    for (const [name, field] of fields)
      expect(field.description, name).toMatch(/\S/u);
    expect(() => z.toJSONSchema(repairInventionInputSchema)).not.toThrow();
  });
});

const FAILED = { passed: false };
const NONE = { kind: "integration", integration: "none" } as const;
/** Node 1 splits into the leaves 1.1 and 1.2. */
const planned = run([
  know("1"),
  decide("1", split("Left", "Right")),
  know("1.1"),
  know("1.2"),
  decide("1.1", unit()),
  decide("1.2", unit()),
]);
const left = built("1.1", { files: ["left.ts"] });
const right = built("1.2", { files: ["right.ts"] });
const leavesBuilt = run([left, right], planned);
const failedSplit = run([built("1", FAILED)], leavesBuilt);

describe("failingNodes", () => {
  it("lists a split whose recorded build failed", () => {
    expect(failedSplit.nodes["1"]?.build?.passed).toBe(false);
    expect(failingNodes(failedSplit)).toEqual(["1"]);
  });

  it("lists no split that passes or has no build yet", () => {
    const passing = run([built("1")], leavesBuilt);
    expect(passing.nodes["1"]?.build?.passed).toBe(true);
    expect(failingNodes(passing)).toEqual([]);
    expect(failingNodes(leavesBuilt)).toEqual([]);
    expect(failingNodes(planned)).toEqual([]);
  });

  it("does not list a failed leaf", () => {
    const broken = built("1.1", { files: ["left.ts"], passed: false });
    const failedLeaf = run([broken], planned);
    expect(failedLeaf.nodes["1.1"]?.build?.passed).toBe(false);
    expect(failingNodes(failedLeaf)).toEqual([]);
  });

  it("does not list a failed split that was set to integration none", () => {
    const none = run([decide("1", NONE)], failedSplit);
    expect(none.nodes["1"]?.build?.passed).toBe(false);
    expect(failingNodes(none)).toEqual([]);
  });

  it("lists failed splits in post-order, the inner one first", () => {
    const deep = run([
      know("1"),
      decide("1", split("Left", "Right")),
      know("1.1"),
      know("1.2"),
      decide("1.1", unit()),
      decide("1.2", split("Inner one", "Inner two")),
      know("1.2.1"),
      know("1.2.2"),
      decide("1.2.1", unit()),
      decide("1.2.2", unit()),
      built("1.1", { files: ["a.ts"] }),
      built("1.2.1", { files: ["b.ts"] }),
      built("1.2.2", { files: ["c.ts"] }),
      built("1.2"),
      built("1", FAILED),
      built("1.2", FAILED),
    ]);
    expect(failingNodes(deep)).toEqual(["1.2", "1"]);
  });
});
