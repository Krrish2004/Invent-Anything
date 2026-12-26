import { describe, expect, it } from "vitest";
import { nestedSourceOf } from "../../domain/invention/inventionNested.js";
import {
  NESTED_DECISION_LINE,
  nestedUpstreamLine,
} from "../../domain/invention/inventionNestedBrief.js";
import { nestedDigest } from "../../domain/invention/inventionNestedDigest.js";
import { NESTED_GOAL_MARK } from "../../domain/invention/inventionNestedRequest.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { inventionStatuses } from "../../domain/invention/inventionStatus.js";
import { PARENT } from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import { LEFT, nestedFlow, unit } from "./InventionInventNestedFlow.fixture.js";

// IA v22 from end to end: the real inventInWorkspace over a parent workspace and the folder of a
// nested invention, with a scripted planner, builder and test runner
// (InventionInventNestedFlow.fixture.ts). The decide-time guard and the import audit are in
// InventionInventNestedFlowGuard.test.ts.

const SECTION = "## Nested inventions";

describe("inventInWorkspace with a nested invention", () => {
  it("builds the nested invention first, pins its leaf, then builds the leaf that depends on it", async () => {
    const run = nestedFlow();
    const value = await run.invent();
    expect(value.phase).toBe("complete");
    expect(value.limitations).toEqual([]);
    expect(value.verification).toEqual({ ok: true, problems: [] });
    // The child has a ledger of its own in its folder, and that invention is complete.
    const child = run.ledgers.get(LEFT)!;
    expect(projectInvention(child).phase).toBe("complete");
    // The parent's leaf is complete by its pin, the digest of the child's ledger; it has no file.
    const parent = run.ledgers.get(PARENT)!;
    expect(inventionStatuses(parent).get("1.1")).toBe("complete");
    expect(parent.nodes["1.1"]?.build).toMatchObject({
      files: [],
      pin: { digest: nestedDigest(child) },
    });
    // The child's builder ran before the builder of the leaf that depends on the nested leaf,
    // and dispatch started no builder for the nested leaf itself.
    expect(run.ran("builder")).toEqual([
      [LEFT, "1"],
      [PARENT, "1.2"],
    ]);
    expect(value.dispatched?.map((row) => row.node_id)).toEqual(["1.2"]);
    expect(value.nested).toMatchObject([
      { node_id: "1.1", path: "left", phase: "complete", pinned: true },
    ]);
  });

  it("emits one nested event for the leaf, and the child's events under its folder", async () => {
    const run = nestedFlow();
    await run.invent();
    const nested = run.events.filter((event) => event.event === "nested");
    expect(nested).toMatchObject([
      { operation: "invent", node_id: "1.1", done: 1, total: 1 },
    ]);
    const operations = run.events.map((event) => event.operation);
    expect(operations).toEqual(
      expect.arrayContaining(["invent@left", "plan_invention@left"]),
    );
  });
});

describe("inventInWorkspace briefs with a nested invention", () => {
  it("gives the child the goal of the leaf, and tells the later briefs of the parent about the nested leaf", async () => {
    const run = nestedFlow();
    await run.invent();
    // The child plans under the goal of the parent's leaf, its interface seen from the folder.
    const root = run.brief(LEFT, "plan-1");
    expect(root).toContain(NESTED_GOAL_MARK);
    expect(root).toContain("src/api.ts exports the entry points.");
    expect(root).not.toContain("left/src/api.ts");
    // With no flag, the planner section appears once the tree holds a nested leaf, and lists it.
    expect(run.brief(PARENT, "plan-1")).not.toContain(SECTION);
    const later = run.brief(PARENT, "plan-1.2");
    expect(later).toContain(SECTION);
    expect(later).toContain("- 1.1 Left, folder left/: left/src/api.ts");
    expect(later).toContain(NESTED_DECISION_LINE);
    // The builder of the leaf that depends on the nested leaf is sent to its folder.
    expect(run.brief(PARENT, "1.2")).toContain(nestedUpstreamLine("left"));
  });

  it("offers nested inventions from the first brief on with the flag, and in the child too", async () => {
    const run = nestedFlow();
    await run.invent({ nested: true });
    expect(run.brief(PARENT, "plan-1")).toContain(SECTION);
    expect(run.brief(LEFT, "plan-1")).toContain(SECTION);
  });
});

describe("inventInWorkspace with a nested invention and a budget", () => {
  it("deducts settled parent planning before the child and counts its journal just once", async () => {
    const run = nestedFlow({ runUsd: 0.25, ceiling: 1.25 });
    const value = await run.invent();
    expect(run.journals.get(PARENT)?.map((row) => row.usd)).toEqual([
      0.25, 0.25, 0.25,
    ]);
    expect(run.journals.get(LEFT)?.map((row) => row.usd)).toEqual([0.25, 0.25]);
    expect(value.spend?.usd).toBe(1.25);
    expect(value.spend_by_kind?.nested?.usd).toBe(0.5);
    expect(run.ran("builder")).toEqual([[LEFT, "1"]]);
    expect(value.limitations?.join("\n")).toContain("budget");
  });

  it("limits the child to what remains after the parent plans", async () => {
    const run = nestedFlow({ runUsd: 0.25, ceiling: 1 });
    const value = await run.invent();
    expect(run.ran("builder")).toEqual([]);
    expect(run.journals.get(LEFT)).toMatchObject([
      { kind: "planner", usd: 0.25 },
    ]);
    expect(value.spend?.usd).toBe(1);
  });

  it("keeps a child's failed suite visible even when the parent pins it and passes", async () => {
    const value = await nestedFlow({ childSuiteFails: true }).invent();
    expect(value.phase).toBe("complete");
    expect(value.whole_suite?.passed).toBe(true);
    expect(value.nested?.[0]?.pinned).toBe(true);
    expect(value.limitations?.join("\n")).toMatch(/left.*child\.test\.ts/u);
  });

  it("adds the child's spend to the parent's and reports it as the nested kind", async () => {
    const run = nestedFlow({ runUsd: 0.4 });
    const value = await run.invent({ max_usd: 10 });
    expect(value.phase).toBe("complete");
    // The parent: three planner runs and one builder run. The child: one of each.
    expect(run.ran("planner")).toHaveLength(4);
    expect(run.ran("builder")).toHaveLength(2);
    expect(value.spend).toEqual({
      usd: expect.closeTo(2.4, 5),
      runs: 6,
      input_tokens: 24,
      output_tokens: 6,
    });
    const ofChild = {
      usd: expect.closeTo(0.8, 5),
      runs: 2,
      input_tokens: 8,
      output_tokens: 2,
    };
    const { nested, spend_by_kind: kinds } = value;
    expect(kinds?.nested).toEqual(ofChild);
    expect(nested?.[0]?.spend).toEqual(ofChild);
    expect([kinds?.planner.runs, kinds?.builder.runs]).toEqual([3, 1]);
  });

  it("stops the parent when the child's spend takes the one budget past its end", async () => {
    const run = nestedFlow({ runUsd: 0.4 });
    const value = await run.invent({ max_usd: 1.5 });
    expect(value.phase).not.toBe("complete");
    // Three planner runs of the parent cost $1.20; the child's first run takes the tree to $1.60.
    expect(value.limitations?.[0]).toBe(
      "The claude spend reached $1.60 of the $1.50 budget, so IA stopped.",
    );
    expect(value.spend?.runs).toBe(4);
    expect(run.ran("builder")).toEqual([]);
  });
});

describe("inventInWorkspace with a nested invention that never builds", () => {
  it("leaves the leaf unpinned with a limitation, and neither dispatches nor replans it", async () => {
    const run = nestedFlow({ builds: (workspace) => workspace !== LEFT });
    const value = await run.invent();
    expect(value.phase).not.toBe("complete");
    expect(value.limitations?.join("\n")).toMatch(
      /^Node 1\.1: nested invention in left is not pinned: /mu,
    );
    // The node keeps its nested decision and has no pin: it was planned once and never reopened.
    const left = run.ledgers.get(PARENT)?.nodes["1.1"];
    expect(nestedSourceOf(left)?.path).toBe("left");
    expect(left?.build).toBeNull();
    const plans = value.planned?.filter((row) => row.node_id === "1.1");
    expect(plans).toHaveLength(1);
    // Dispatch claimed neither the nested leaf nor the leaf that waits for it.
    expect(value.dispatched).toEqual([]);
    const rows = value.nested ?? [];
    expect(rows[0]).toMatchObject({ pinned: false, moved: true });
    expect(rows.some((row) => row.pinned)).toBe(false);
  });
});

describe("inventInWorkspace resumes a nested invention", () => {
  it("reverifies a changed child of a complete parent and rebuilds its dependent", async () => {
    const run = nestedFlow();
    await run.invent();
    const parent = () => run.ledgers.get(PARENT)!.nodes["1.1"]!.build!;
    const previous = parent().pin?.digest;
    const changed = "b".repeat(64);
    run.childFiles.set("src/api.ts", changed);
    const resumed = await run.invent({ rounds: 1 });
    expect(resumed.phase).toBe("complete");
    expect(resumed.verification?.ok).toBe(true);
    expect(resumed.planned).toEqual([]);
    expect(resumed.nested).toMatchObject([{ path: "left", pinned: true }]);
    const child = run.ledgers.get(LEFT)!;
    expect(child.nodes["1"]?.build?.files[0]?.sha256).toBe(changed);
    expect(parent().pin?.digest).toBe(nestedDigest(child));
    expect(parent().pin?.digest).not.toBe(previous);
    expect(run.ran("builder")).toEqual([
      [LEFT, "1"],
      [PARENT, "1.2"],
      [PARENT, "1.2"],
    ]);
    const again = await run.invent();
    expect(again.nested).toBeUndefined();
    expect(again.dispatched).toEqual([]);
  });

  it("rechecks a changed child test without rebuilding the dependent", async () => {
    const run = nestedFlow();
    await run.invent();
    const revision = run.ledgers.get(PARENT)?.revision;
    const changed = "c".repeat(64);
    run.childFiles.set("src/api.test.ts", changed);
    const resumed = await run.invent();
    expect(resumed.verification?.ok).toBe(true);
    expect(resumed.dispatched).toEqual([]);
    expect(run.ledgers.get(PARENT)?.revision).toBe(revision);
    expect(resumed.nested).toMatchObject([{ path: "left", pinned: true }]);
    const child = run.ledgers.get(LEFT)!;
    expect(child.nodes["1"]?.build?.test_files[0]?.sha256).toBe(changed);
  });

  it("reports a missing pinned child without starting a replacement", async () => {
    const run = nestedFlow();
    await run.invent();
    run.ledgers.delete(LEFT);
    const resumed = await run.invent();
    expect(resumed.verification?.ok).toBe(false);
    expect(resumed.nested).toBeUndefined();
    expect(run.ledgers.has(LEFT)).toBe(false);
  });

  it("keeps dependents idle when the edited child fails reverify", async () => {
    let fail = false;
    const run = nestedFlow({
      childTestFails: (command) => fail && command.includes("src/api.test.ts"),
    });
    await run.invent();
    run.childFiles.set("src/api.ts", "b".repeat(64));
    fail = true;
    const resumed = await run.invent({ rounds: 1 });
    expect(resumed.verification?.ok).toBe(false);
    expect(resumed.dispatched).toEqual([]);
    expect(resumed.nested).toMatchObject([{ path: "left", pinned: false }]);
    expect(resumed.limitations?.join("\n")).toContain("left is not pinned");
  });

  it("finishes the child in a second call and plans no node again", async () => {
    // The child's builder fails once: only the first delete finds the folder in the set.
    const failing = new Set([LEFT]);
    const builds = (workspace: string) => !failing.delete(workspace);
    const run = nestedFlow({ builds });
    const first = await run.invent({ rounds: 1 });
    expect(first.phase).not.toBe("complete");
    expect(first.dispatched).toEqual([]);
    expect(first.nested).toMatchObject([
      { node_id: "1.1", pinned: false, moved: true },
    ]);
    const child = run.ledgers.get(LEFT)!;
    expect(projectInvention(child).phase).not.toBe("complete");
    const planned = run.ran("planner");
    expect(planned).toHaveLength(4);
    const second = await run.invent({ nested: false });
    expect(second.phase).toBe("complete");
    expect(second.limitations).toEqual([]);
    // Neither workspace planned again: the parent's three nodes and the child's leaf stood.
    expect(second.planned).toEqual([]);
    expect(run.ran("planner")).toEqual(planned);
    expect(run.ran("builder")).toEqual([
      [LEFT, "1"],
      [LEFT, "1"],
      [PARENT, "1.2"],
    ]);
    expect(second.nested).toMatchObject([
      { node_id: "1.1", phase: "complete", pinned: true, moved: true },
    ]);
  });
});

describe("inventInWorkspace with no nested invention", () => {
  it("reports no nested field, emits no nested event and briefs no nested section", async () => {
    const leaves = new Map([
      ["1.1", unit(["src/a.ts"])],
      ["1.2", unit(["src/b.ts"])],
    ]);
    const run = nestedFlow({ decide: (_workspace, id) => leaves.get(id) });
    const value = await run.invent();
    expect(value.phase).toBe("complete");
    expect(value.limitations).toEqual([]);
    expect(value).not.toHaveProperty("nested");
    expect(value).not.toHaveProperty("spend_by_kind");
    expect(run.ledgers.has(LEFT)).toBe(false);
    const nested = run.events.filter(
      (event) => event.event === "nested" || event.operation.includes("@"),
    );
    expect(nested).toEqual([]);
    const briefs = run.plannerBriefs();
    expect(briefs).toHaveLength(3);
    expect(briefs.join("\n")).not.toContain(SECTION);
    expect(briefs.join("\n")).not.toContain(NESTED_DECISION_LINE);
  });
});
