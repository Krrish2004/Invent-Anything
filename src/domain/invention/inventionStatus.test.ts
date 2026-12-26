import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import {
  INVENTION_NODE_STATUSES,
  buildStampOf,
  decompositionClosed,
  interfaceStampOf,
  inventionStatuses,
  passingBuildId,
  upstreamIdsOf,
  upstreamStampsOf,
} from "./inventionStatus.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "ref" }],
};
const split: InventionDecision = { kind: "split", glue: "glue" };
const atomic: InventionDecision = {
  kind: "atomic_fact",
  statement: "fact",
  sources: knowledge.sources,
};
const blocked: InventionDecision = {
  kind: "blocked",
  constraint: "c",
  unblock_condition: null,
};
const invariantBlocked: InventionDecision = { ...blocked, invariant: true };
const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const build = (
  build_id: number,
  upstream_build_ids: (number | null)[] = [],
  passed = true,
): InventionBuild => ({
  build_id,
  passed,
  attempts: 1,
  files: [],
  test_files: [],
  loc: 0,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids,
});
const node = (
  node_id: string,
  decision: InventionDecision | null,
  options: { known?: boolean; build?: InventionBuild | null } = {},
): InventionNode => ({
  node_id,
  title: node_id,
  goal: "goal",
  knowledge: options.known === false ? null : knowledge,
  decision,
  build: options.build ?? null,
});
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 20,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});
const statusOf = (ledger: InventionLedger, id: string) =>
  inventionStatuses(ledger).get(id);

describe("inventionStatuses", () => {
  it("lists the eight statuses", () => {
    expect(INVENTION_NODE_STATUSES).toHaveLength(8);
  });

  it("reports needs_knowledge before anything else", () => {
    const ledger = ledgerOf(node("1", split, { known: false }));
    expect(statusOf(ledger, "1")).toBe("needs_knowledge");
  });

  it("reports needs_decision", () => {
    expect(statusOf(ledgerOf(node("1", null)), "1")).toBe("needs_decision");
  });

  it("reports a contingent blocked node as needs_resolution", () => {
    expect(statusOf(ledgerOf(node("1", blocked)), "1")).toBe(
      "needs_resolution",
    );
    expect(
      statusOf(ledgerOf(node("1", { ...blocked, invariant: false })), "1"),
    ).toBe("needs_resolution");
  });

  it("reports an invariant blocked node as blocked", () => {
    expect(statusOf(ledgerOf(node("1", invariantBlocked)), "1")).toBe(
      "blocked",
    );
  });

  it("orders needs_resolution right after needs_decision", () => {
    expect(INVENTION_NODE_STATUSES.slice(0, 4)).toEqual([
      "needs_knowledge",
      "needs_decision",
      "needs_resolution",
      "blocked",
    ]);
  });

  it("reports an atomic fact as complete", () => {
    expect(statusOf(ledgerOf(node("1", atomic)), "1")).toBe("complete");
  });

  it("reports a buildable leaf without a build as ready_to_build", () => {
    expect(statusOf(ledgerOf(node("1", buildable())), "1")).toBe(
      "ready_to_build",
    );
  });

  it("reports a buildable leaf with a passing build as complete", () => {
    const ledger = ledgerOf(node("1", buildable(), { build: build(3) }));
    expect(statusOf(ledger, "1")).toBe("complete");
  });

  it("does not count a failed build", () => {
    const failed = build(3, [], false);
    const ledger = ledgerOf(node("1", buildable(), { build: failed }));
    expect(statusOf(ledger, "1")).toBe("ready_to_build");
  });

  it("makes a split node ready only when both children are complete", () => {
    const waiting = ledgerOf(
      node("1", split),
      node("1.1", atomic),
      node("1.2", buildable()),
    );
    expect(statusOf(waiting, "1")).toBe("waiting");
    const ready = ledgerOf(
      node("1", split),
      node("1.1", atomic),
      node("1.2", buildable(), { build: build(4) }),
    );
    expect(statusOf(ready, "1")).toBe("ready_to_build");
  });

  it("waits when a child is missing", () => {
    const ledger = ledgerOf(node("1", split), node("1.1", atomic));
    expect(statusOf(ledger, "1")).toBe("waiting");
  });

  it("completes a split parent built against the current child builds", () => {
    const ledger = ledgerOf(
      node("1", split, { build: build(6, [null, 5]) }),
      node("1.1", atomic),
      node("1.2", buildable(), { build: build(5) }),
    );
    expect(statusOf(ledger, "1")).toBe("complete");
  });

  it("returns a parent to ready_to_build when a child build changes", () => {
    const ledger = ledgerOf(
      node("1", split, { build: build(10, [5]) }),
      node("1.1", buildable(), { build: build(9) }),
      node("1.2", atomic),
    );
    expect(statusOf(ledger, "1")).toBe("ready_to_build");
  });

  it("requires the recorded array to hold null for an atomic upstream", () => {
    const children = [node("1.1", atomic), node("1.2", atomic)];
    const matching = ledgerOf(
      node("1", split, { build: build(2, [null, null]) }),
      ...children,
    );
    expect(statusOf(matching, "1")).toBe("complete");
    const short = ledgerOf(
      node("1", split, { build: build(2, []) }),
      ...children,
    );
    expect(statusOf(short, "1")).toBe("ready_to_build");
  });

  it("waits for an incomplete dependency of a buildable leaf", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable()),
      node("1.2", buildable(["1.1"])),
    );
    expect(statusOf(ledger, "1.2")).toBe("waiting");
  });

  it("completes a dependent built against a complete dependency", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable(), { build: build(7) }),
      node("1.2", buildable(["1.1"]), { build: build(8, [7]) }),
    );
    expect(statusOf(ledger, "1.2")).toBe("complete");
  });

  it("treats an absent dependency as not complete", () => {
    const ledger = ledgerOf(node("1", buildable(["1.1"])));
    expect(statusOf(ledger, "1")).toBe("waiting");
  });
});

describe("split dependencies", () => {
  const glued: InventionDecision = {
    kind: "split",
    glue: "g",
    depends_on: ["1.1"],
  };
  it("waits for a dependency outside its children, then follows its build", () => {
    const tree = (dep: InventionNode, parent: InventionNode) =>
      ledgerOf(
        node("1", split),
        node("1.1", atomic),
        parent,
        dep,
        node("1.2.1", atomic),
        node("1.2.2", atomic),
      );
    const waiting = tree(node("1.1", buildable()), node("1.2", glued));
    expect(statusOf(waiting, "1.2")).toBe("waiting");
    const built = node("1.1", buildable(), { build: build(7) });
    expect(statusOf(tree(built, node("1.2", glued)), "1.2")).toBe(
      "ready_to_build",
    );
    const done = node("1.2", glued, { build: build(8, [null, null, 7]) });
    expect(statusOf(tree(built, done), "1.2")).toBe("complete");
    const rebuilt = node("1.1", buildable(), { build: build(9) });
    expect(statusOf(tree(rebuilt, done), "1.2")).toBe("ready_to_build");
  });
  it("upstreamIdsOf lists children then depends_on", () => {
    expect(upstreamIdsOf(node("1.2", glued))).toEqual([
      "1.2.1",
      "1.2.2",
      "1.1",
    ]);
    expect(upstreamIdsOf(node("1.2", { ...glued, depends_on: [] }))).toEqual([
      "1.2.1",
      "1.2.2",
    ]);
  });
});

describe("helpers", () => {
  it("upstreamIdsOf follows the decision kind", () => {
    expect(upstreamIdsOf(node("1.2", split))).toEqual(["1.2.1", "1.2.2"]);
    expect(upstreamIdsOf(node("1", buildable(["1.1"])))).toEqual(["1.1"]);
    expect(upstreamIdsOf(node("1", atomic))).toEqual([]);
    expect(upstreamIdsOf(node("1", blocked))).toEqual([]);
    expect(upstreamIdsOf(node("1", null))).toEqual([]);
  });

  it("passingBuildId is null without a passing build", () => {
    expect(passingBuildId(node("1", null))).toBeNull();
    expect(
      passingBuildId(node("1", null, { build: build(2, [], false) })),
    ).toBeNull();
    expect(passingBuildId(node("1", null, { build: build(2) }))).toBe(2);
  });

  it("decompositionClosed is false while any node needs knowledge or a decision", () => {
    expect(decompositionClosed(new Map())).toBe(true);
    expect(decompositionClosed(new Map([["1", "waiting"]]))).toBe(true);
    expect(decompositionClosed(new Map([["1", "needs_decision"]]))).toBe(false);
    expect(decompositionClosed(new Map([["1", "needs_resolution"]]))).toBe(
      false,
    );
    expect(decompositionClosed(new Map([["1", "blocked"]]))).toBe(true);
    expect(decompositionClosed(new Map([["1", "needs_knowledge"]]))).toBe(
      false,
    );
  });
});

describe("interface stamps", () => {
  const stamped = (id: number, interface_id: number): InventionBuild => ({
    ...build(id),
    interface_id,
  });
  const glued: InventionDecision = {
    kind: "split",
    glue: "g",
    depends_on: ["1.1"],
  };
  const tree = (dep: InventionNode, parent: InventionNode) =>
    ledgerOf(
      node("1", split),
      dep,
      parent,
      node("1.2.1", atomic),
      node("1.2.2", atomic),
    );

  it("interfaceStampOf prefers interface_id, then build_id, else null", () => {
    expect(interfaceStampOf(node("1", null))).toBeNull();
    expect(
      interfaceStampOf(node("1", null, { build: build(2, [], false) })),
    ).toBeNull();
    expect(interfaceStampOf(node("1", null, { build: build(2) }))).toBe(2);
    expect(interfaceStampOf(node("1", null, { build: stamped(9, 4) }))).toBe(4);
  });

  it("upstreamStampsOf uses build ids for children and interface ids for dependencies", () => {
    const dep = node("1.1", buildable(), { build: stamped(9, 4) });
    const ledger = tree(dep, node("1.2", glued));
    expect(upstreamStampsOf(ledger, node("1.2", glued))).toEqual([
      null,
      null,
      4,
    ]);
    const kids = ledgerOf(
      node("1.2", split),
      node("1.2.1", buildable(), { build: stamped(7, 3) }),
      node("1.2.2", atomic),
    );
    expect(upstreamStampsOf(kids, node("1.2", split))).toEqual([7, null]);
    expect(upstreamStampsOf(kids, node("1.2.2", atomic))).toEqual([]);
  });

  it("upstreamStampsOf gives null for an absent or failed dependency", () => {
    const failed = node("1.1", buildable(), { build: build(2, [], false) });
    const ledger = ledgerOf(failed, node("1.2", buildable(["1.1", "1.9"])));
    expect(
      upstreamStampsOf(ledger, node("1.2", buildable(["1.1", "1.9"]))),
    ).toEqual([null, null]);
  });

  it("keeps a depends_on dependent complete when the interface id is unchanged", () => {
    const dependent = (stamp: number) =>
      node("1.2", buildable(["1.1"]), { build: build(8, [stamp]) });
    const rebuilt = node("1.1", buildable(), { build: stamped(12, 7) });
    const ledger = ledgerOf(node("1", split), rebuilt, dependent(7));
    expect(statusOf(ledger, "1.2")).toBe("complete");
  });

  it("makes the dependent ready_to_build when the interface id changes", () => {
    const rebuilt = node("1.1", buildable(), { build: stamped(12, 12) });
    const dependent = node("1.2", buildable(["1.1"]), {
      build: build(8, [7]),
    });
    const ledger = ledgerOf(node("1", split), rebuilt, dependent);
    expect(statusOf(ledger, "1.2")).toBe("ready_to_build");
  });

  it("treats an old build as stamping its build_id", () => {
    const old = node("1.1", buildable(), { build: build(7) });
    const dependent = node("1.2", buildable(["1.1"]), {
      build: build(8, [7]),
    });
    expect(statusOf(ledgerOf(node("1", split), old, dependent), "1.2")).toBe(
      "complete",
    );
  });

  it("makes a split parent ready_to_build whenever a child rebuilds, even with the same interface", () => {
    const parent = node("1", split, { build: build(8, [7, 6]) });
    const child = node("1.1", buildable(), { build: stamped(9, 7) });
    const other = node("1.2", buildable(), { build: build(6) });
    expect(statusOf(ledgerOf(parent, child, other), "1")).toBe(
      "ready_to_build",
    );
  });
});

describe("inventionStatuses with a stale set", () => {
  const built = () =>
    ledgerOf(
      node("1", split, { build: build(3, [1, 2]) }),
      node("1.1", buildable(), { build: build(1) }),
      node("1.2", buildable(), { build: build(2) }),
    );

  it("matches the v3 statuses when the set is omitted or empty", () => {
    const ledger = built();
    expect([...inventionStatuses(ledger, new Set())]).toEqual([
      ...inventionStatuses(ledger),
    ]);
    expect(statusOf(ledger, "1")).toBe("complete");
  });

  it("marks a built node in the set as stale and its parent as waiting", () => {
    const statuses = inventionStatuses(built(), new Set(["1.1"]));
    expect(statuses.get("1.1")).toBe("stale");
    expect(statuses.get("1.2")).toBe("complete");
    expect(statuses.get("1")).toBe("waiting");
  });

  it("makes a depends_on dependent wait for a stale node", () => {
    const ledger = ledgerOf(
      node("1", split, { build: build(4, [2, 3]) }),
      node("1.1", buildable(), { build: build(2) }),
      node("1.2", buildable(["1.1"]), { build: build(3, [2]) }),
    );
    const statuses = inventionStatuses(ledger, new Set(["1.1"]));
    expect(statuses.get("1.2")).toBe("waiting");
  });

  it("ignores a set member that has no passing build", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable(), { build: build(1, [], false) }),
      node("1.2", buildable()),
    );
    const statuses = inventionStatuses(ledger, new Set(["1.1", "1.2"]));
    expect(statuses.get("1.1")).toBe("ready_to_build");
    expect(statuses.get("1.2")).toBe("ready_to_build");
  });

  it("keeps a stale node stale while its upstream is also stale", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable(), { build: build(1) }),
      node("1.2", buildable(["1.1"]), { build: build(2, [1]) }),
    );
    const statuses = inventionStatuses(ledger, new Set(["1.1", "1.2"]));
    expect(statuses.get("1.1")).toBe("stale");
    expect(statuses.get("1.2")).toBe("stale");
  });
});

describe("integration none", () => {
  const none: InventionDecision = {
    kind: "split",
    glue: "g",
    integration: "none",
  };
  const built = (id: string, build_id: number, interface_id?: number) =>
    node(id, buildable(), {
      build: { ...build(build_id), ...(interface_id && { interface_id }) },
    });
  // 1 -> 1.1 leaf, 1.2 none-split -> 1.2.1, 1.2.2 leaves.
  const tree = (
    left: InventionNode,
    right: InventionNode,
    root: InventionNode = node("1", split),
  ) => ledgerOf(root, node("1.1", atomic), node("1.2", none), left, right);
  const leaves = (a: number, b: number) =>
    tree(built("1.2.1", a), built("1.2.2", b));

  it("completes with its children, without a build, and waits otherwise", () => {
    expect(statusOf(leaves(3, 4), "1.2")).toBe("complete");
    const waiting = tree(node("1.2.1", buildable()), built("1.2.2", 4));
    expect(statusOf(waiting, "1.2")).toBe("waiting");
  });

  it("waits for its depends_on too", () => {
    const glued: InventionDecision = { ...none, depends_on: ["1.1"] };
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", buildable()),
      node("1.2", glued),
      built("1.2.1", 3),
      built("1.2.2", 4),
    );
    expect(statusOf(ledger, "1.2")).toBe("waiting");
  });

  it("is never stale, even in the stale set", () => {
    const stale = new Set(["1.2"]);
    expect(inventionStatuses(leaves(3, 4), stale).get("1.2")).toBe("complete");
  });

  it("stamps the max of its children's build stamps, ignoring atomic ones", () => {
    const ledger = leaves(3, 4);
    expect(buildStampOf(ledger, node("1.2", none))).toBe(4);
    expect(buildStampOf(ledger, node("1.2.1", buildable()))).toBeNull();
    const atomics = tree(node("1.2.1", atomic), node("1.2.2", atomic));
    expect(buildStampOf(atomics, node("1.2", none))).toBeNull();
  });

  it("makes the grandparent ready_to_build when a grandchild rebuilds", () => {
    const grand = node("1", split, { build: build(9, [null, 4]) });
    expect(
      statusOf(tree(built("1.2.1", 3), built("1.2.2", 4), grand), "1"),
    ).toBe("complete");
    const rebuilt = tree(built("1.2.1", 12), built("1.2.2", 4), grand);
    expect(upstreamStampsOf(rebuilt, grand)).toEqual([null, 12]);
    expect(statusOf(rebuilt, "1")).toBe("ready_to_build");
  });

  it("keeps a depends_on dependent complete while interface digests hold", () => {
    const make = (interfaceId: number, buildId: number) =>
      ledgerOf(
        node("1", split),
        node("1.1", none),
        node("1.2", buildable(["1.1"]), { build: build(20, [5]) }),
        built("1.1.1", buildId, interfaceId),
        built("1.1.2", 2),
      );
    expect(interfaceStampOf(node("1.1", none), make(5, 5))).toBe(5);
    expect(statusOf(make(5, 30), "1.2")).toBe("complete");
    expect(statusOf(make(30, 30), "1.2")).toBe("ready_to_build");
  });

  it("leaves splits without integration as they were", () => {
    const ledger = ledgerOf(
      node("1", split),
      node("1.1", atomic),
      node("1.2", split),
      built("1.2.1", 3),
      built("1.2.2", 4),
    );
    expect(statusOf(ledger, "1.2")).toBe("ready_to_build");
    expect(
      statusOf(
        ledgerOf(
          node("1", split),
          node("1.1", atomic),
          node("1.2", { ...split, integration: "tests" }),
          built("1.2.1", 3),
          built("1.2.2", 4),
        ),
        "1.2",
      ),
    ).toBe("ready_to_build");
  });
});
