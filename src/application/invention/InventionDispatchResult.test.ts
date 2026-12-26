import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { endToEndGaps } from "../../domain/invention/inventionEndToEnd.js";
import {
  INVENTION_LEDGER_FORMAT,
  inventionLedgerSchema,
  type InventionLedger,
} from "../../domain/invention/inventionLedger.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { err, ok } from "../../domain/result.js";
import {
  finishedNow,
  previewOf,
  type DispatchEnd,
} from "./InventionDispatchResult.js";
import type { LeafOutcome } from "./InventionDispatchTypes.js";
import type { InventionLedgerStore } from "./InventionServiceSupport.js";

const WS = "/work/space";
const sources = [{ basis: "observed", reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };

type Part = { decision: unknown; build?: unknown };

const unit = (files: string[], depends_on: string[] = []) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on,
  files,
});
const glued = {
  kind: "split",
  glue: "join",
  integration: "tests",
  test_command: ["glue-test"],
};
/** A split with no integration decision and no test command: the glue step has nothing to run for it. */
const bare = { kind: "split", glue: "join" };
/** A recorded build; a passing one is built against no upstream, as a leaf without dependencies is. */
const built = (build_id: number, passed = true) => ({
  build_id,
  passed,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 5,
  test_command: ["glue-test"],
  exit_code: passed ? 0 : 1,
  duration_ms: 1,
  upstream_build_ids: [],
});

/**
 * A root that needs no build over two splits, 1.1 and 1.2, each over two built leaves. Neither
 * split was built, so both are ready; neither has anything the glue step could run, so both are
 * left to the caller.
 */
const BASE: Record<string, Part> = {
  "1": { decision: { kind: "split", glue: "join", integration: "none" } },
  "1.1": { decision: bare },
  "1.2": { decision: bare },
  "1.1.1": { decision: unit(["a.ts"]), build: built(1) },
  "1.1.2": { decision: unit(["b.ts"]), build: built(2) },
  "1.2.1": { decision: unit(["c.ts"]), build: built(3) },
  "1.2.2": { decision: unit(["d.ts"]), build: built(4) },
};

/** The base tree with the nodes of `over` in place of its own, at this revision. */
const tree = (
  over: Record<string, Part> = {},
  revision = 7,
): InventionLedger => {
  const parts: Record<string, Part> = { ...BASE, ...over };
  return inventionLedgerSchema.parse({
    format: INVENTION_LEDGER_FORMAT,
    version: 1,
    name: "T",
    revision,
    nodes: Object.fromEntries(
      Object.entries(parts).map(([node_id, part]) => [
        node_id,
        {
          node_id,
          title: `Node ${node_id}`,
          goal: "g",
          knowledge,
          decision: part.decision,
          build: part.build ?? null,
        },
      ]),
    ),
  });
};

/** Split 1.1 with a recorded build that failed: ready, and a build reverify would run again. */
const REBUILT = { "1.1": { decision: glued, build: built(5, false) } };
/** Split 1.1 with an integration test and no build yet: ready, and the glue step builds it. */
const PLANNED = { "1.1": { decision: glued } };
/** Leaf 1.2.1 runs on top of leaf 1.1.1, so the root has an end-to-end gap. */
const SEQUENCE = { "1.2.1": { decision: unit(["c.ts"], ["1.1.1"]) } };

const passed = (node_id: string): LeafOutcome => ({
  node_id,
  attempts: 1,
  passed: true,
});
const failedGlue = (node_id: string): LeafOutcome => ({
  node_id,
  attempts: 1,
  passed: false,
  glue: true,
  reason: `Node ${node_id}'s rebuild ran and its tests failed: glue broke`,
});
const stalled: LeafOutcome = {
  node_id: "1.2.1",
  attempts: 0,
  passed: false,
  not_started: true,
  reason: "The builder could not start: spawn ENOENT",
};

/** The end of an apply call over these rows, with room left under its limit of 50. */
const end = (
  dispatched: readonly LeafOutcome[] = [],
  over: Partial<DispatchEnd> = {},
): DispatchEnd => ({
  request: { workspace: WS, limit: 50 },
  dispatched,
  leaves: 0,
  small: {},
  ...over,
});

const storeOf = (ledger: InventionLedger | null) => {
  const read = vi.fn(async () => ok(ledger));
  return { read, store: { read } as unknown as InventionLedgerStore };
};

const finish = async (ledger: InventionLedger, call: DispatchEnd) => {
  const result = await finishedNow(storeOf(ledger).store, call);
  if (!result.ok) throw result.error;
  return result.value;
};

describe("finishedNow", () => {
  it("projects the ledger as it is stored now, with a copy of the rows", async () => {
    const rows = [passed("1.1.1"), failedGlue("1.1")];
    const { read, store } = storeOf(tree(REBUILT, 9));
    const result = await finishedNow(store, end(rows));
    if (!result.ok) throw result.error;
    expect(read).toHaveBeenCalledWith(WS, "dispatch_invention");
    expect(result.value.revision).toBe(9);
    expect(result.value.phase).toBe("building");
    expect(result.value.dispatched).toEqual(rows);
    expect(result.value.dispatched).not.toBe(rows);
  });

  it("returns a failed or an empty read as the error", async () => {
    const gone = {
      read: async () =>
        err(new AnalysisInputError("read", { userMessage: "disk gone" })),
    } as unknown as InventionLedgerStore;
    const failed = await finishedNow(gone, end());
    expect(!failed.ok && failed.error.userMessage).toBe("disk gone");
    const empty = await finishedNow(storeOf(null).store, end());
    expect(!empty.ok && empty.error.userMessage).toContain("no invention yet");
  });

  it("sums the spend and lists the removed files once, sorted", async () => {
    const spend = { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 2 };
    const rows: LeafOutcome[] = [
      { ...passed("1.1.1"), spend, removed: ["b.py", "a.py"] },
      { ...passed("1.1.2"), spend, removed: ["a.py"] },
      passed("1.2.1"),
    ];
    const value = await finish(tree(), end(rows));
    expect(value.spend).toEqual({
      usd: 1,
      runs: 2,
      input_tokens: 20,
      output_tokens: 4,
    });
    expect(value.removed).toEqual(["a.py", "b.py"]);
  });

  it("omits spend, removed files, limitations and small_loc_used when there is none", async () => {
    const value = await finish(tree(), end([passed("1.2.1")]));
    for (const field of ["spend", "removed", "limitations", "small_loc_used"])
      expect(value).not.toHaveProperty(field);
  });

  it("carries the small_loc_used field of the call", async () => {
    const used = { limit: 40, reason: "configured" };
    const call = end([], { small: { small_loc_used: used } });
    expect((await finish(tree(), call)).small_loc_used).toEqual(used);
  });

  it("lists a builder that could not start, then the tree's gaps", async () => {
    const gapped = tree(SEQUENCE);
    const gaps = endToEndGaps(gapped);
    expect(gaps).toHaveLength(1);
    const value = await finish(gapped, end([stalled]));
    expect(value.limitations).toEqual([
      "Node 1.2.1: the builder could not start (spawn ENOENT), so IA stopped; fix it and rerun.",
      ...gaps,
    ]);
  });
});

describe("finishedNow next", () => {
  it("keeps the projected step when no row failed on glue or on a decision", async () => {
    const ledger = tree();
    const value = await finish(ledger, end([passed("1.2.1")]));
    expect(value.next).toEqual(projectInvention(ledger).next);
    expect(value.next).toMatchObject({ action: "build", node_id: "1.1" });
  });

  it("sends the caller to the split whose glue build failed", async () => {
    const value = await finish(tree(REBUILT), end([failedGlue("1.1")]));
    expect(value.next).toMatchObject({
      action: "build",
      node_id: "1.1",
      title: "Node 1.1",
    });
    expect(value.next.guidance).toContain(
      "Split 1.1's integration test failed. Node 1.1's rebuild ran and its tests failed: glue broke",
    );
    expect(value.next.guidance).toContain("call dispatch_invention again");
    expect(value.next.guidance).not.toContain("submit_invention_build");
  });

  it("lets a decision fault win over a failed glue row", async () => {
    const faulted: LeafOutcome = {
      node_id: "1.2.2",
      attempts: 1,
      passed: false,
      decision_fault: true,
      reason: "The test command did not run.",
    };
    const rows = [failedGlue("1.1"), faulted];
    const value = await finish(tree(REBUILT), end(rows));
    expect(value.next).toMatchObject({ action: "decide", node_id: "1.2.2" });
    expect(value.next.guidance).toContain('decide kind "reopen"');
    expect(value.next.guidance).toContain("The test command did not run.");
  });
});

describe("finishedNow splits the glue pass left unbuilt", () => {
  const limited = (limit: number, node_ids?: string[]) => ({
    request: {
      workspace: WS,
      limit,
      ...(node_ids !== undefined && { node_ids }),
    },
  });
  const limitationsOf = async (ledger: InventionLedger, call: DispatchEnd) =>
    (await finish(ledger, call)).limitations;

  it("names a ready split with a recorded build that got no row", async () => {
    const value = await finish(tree(REBUILT), end([passed("1.2.1")]));
    expect(value.limitations).toEqual([
      expect.stringMatching(
        /^Split 1\.1 was not rebuilt: .* Call reverify_invention, /u,
      ),
    ]);
    // `next` says the same: a build of the split submitted by hand would be refused.
    expect(value.next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(value.next.guidance).toBe(value.limitations?.[0]);
    expect(value.next.guidance).toContain("reverify_invention");
    expect(value.next.guidance).not.toContain("submit_invention_build");
  });

  it("names a ready split with an integration test that was never built", async () => {
    const value = await finish(tree(PLANNED), end());
    expect(value.limitations).toEqual([
      expect.stringMatching(
        /^Split 1\.1 was not built: .* then call dispatch_invention again\.$/u,
      ),
    ]);
    // Reverify alone builds no never-built split, so the line ends at a new dispatch call.
    expect(value.next).toMatchObject({ action: "build", node_id: "1.1" });
    expect(value.next.guidance).toBe(value.limitations?.[0]);
    expect(value.next.guidance).toContain("reverify_invention");
    expect(value.next.guidance).not.toContain("submit_invention_build");
  });

  it("names only the splits the glue step builds", async () => {
    const commanded = { ...bare, test_command: ["glue-test"] };
    const byCommand = tree({ "1.1": { decision: commanded } });
    expect(await limitationsOf(byCommand, end())).toEqual([
      expect.stringMatching(/^Split 1\.1 was not built: /u),
    ]);
    // Nothing to run: the caller builds the split by hand, as the projected step says.
    const value = await finish(tree(), end());
    expect(value).not.toHaveProperty("limitations");
    expect(value.next).toEqual(projectInvention(tree()).next);
    expect(value.next.guidance).toContain("submit_invention_build");
    // Integration none: the split completes with its children and is never built.
    const joined = { ...commanded, integration: "none" };
    const whole = tree({ "1.1": { decision: joined } });
    expect(await limitationsOf(whole, end())).toBeUndefined();
  });

  it("keeps the projected step when it is for another node than the split it names", async () => {
    const failed = { decision: glued, build: built(5, false) };
    const ledger = tree({ "1.2": failed });
    const value = await finish(ledger, end());
    expect(value.limitations).toEqual([
      expect.stringMatching(/^Split 1\.2 was not rebuilt: /u),
    ]);
    expect(value.next).toEqual(projectInvention(ledger).next);
    expect(value.next).toMatchObject({ action: "build", node_id: "1.1" });
  });

  it("says nothing of a split the call built, was told to skip or did not select", async () => {
    const ledger = tree(REBUILT);
    const quiet = [
      end([failedGlue("1.1")]),
      end([], { skipGlue: new Set(["1.1"]) }),
      end([], limited(50, ["1.2"])),
    ];
    for (const call of quiet)
      expect(await limitationsOf(ledger, call)).toBeUndefined();
    const named = end([], limited(50, ["1.1"]));
    expect(await limitationsOf(ledger, named)).toHaveLength(1);
  });

  it("says nothing when no place was left under the limit", async () => {
    const ledger = tree(REBUILT);
    const leaves = { leaves: 2 };
    const full = end([], { ...limited(2), ...leaves });
    expect(await limitationsOf(ledger, full)).toBeUndefined();
    // A glued split takes a place as a leaf does.
    const glue = end([failedGlue("1.2")], { ...limited(3), ...leaves });
    expect(await limitationsOf(ledger, glue)).toBeUndefined();
    const room = end([failedGlue("1.2")], { ...limited(4), ...leaves });
    expect(await limitationsOf(ledger, room)).toHaveLength(1);
  });

  it("says nothing after a builder that could not start or while a node is undecided", async () => {
    const halted = await limitationsOf(tree(REBUILT), end([stalled]));
    expect(halted).toEqual([expect.stringContaining("could not start")]);
    const open = tree({ ...REBUILT, "1.2.2": { decision: null } });
    expect(await limitationsOf(open, end())).toBeUndefined();
  });
});

describe("previewOf", () => {
  const command = ["builder", "--brief"];

  it("lists a row for each leaf with the command it would run", () => {
    const value = previewOf(tree({}, 11), ["1.1.1", "1.1.2"], command, {});
    const reason = "builder --brief <brief>";
    expect(value.dispatched).toEqual([
      { node_id: "1.1.1", attempts: 0, passed: false, reason },
      { node_id: "1.1.2", attempts: 0, passed: false, reason },
    ]);
    expect(value.revision).toBe(11);
    expect(value).not.toHaveProperty("limitations");
  });

  it("carries the tree's gaps and the small_loc_used field", () => {
    const gapped = tree(SEQUENCE);
    const used = { limit: 40, reason: "configured" };
    const value = previewOf(gapped, [], command, { small_loc_used: used });
    expect(value.limitations).toEqual(endToEndGaps(gapped));
    expect(value.limitations).toHaveLength(1);
    expect(value.dispatched).toEqual([]);
    expect(value.small_loc_used).toEqual(used);
  });

  it("says nothing of a split a glue pass would leave unbuilt", () => {
    const value = previewOf(tree(REBUILT), ["1.2.1"], command, {});
    expect(value).not.toHaveProperty("limitations");
  });
});
