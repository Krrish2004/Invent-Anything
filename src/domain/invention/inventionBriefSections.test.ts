import { describe, expect, it } from "vitest";
import {
  briefDecisionSection,
  briefNodeSection,
  briefUpstreamSection,
} from "./inventionBriefSections.js";
import type {
  InventionDecision,
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a parser",
  what_it_does: "parses text",
  how_it_works: "single pass",
  sources: [{ basis: "derived", reference: "RFC 1" }],
};

const node = (
  id: string,
  decision: InventionNode["decision"],
  overrides: Partial<InventionNode> = {},
): InventionNode => ({
  node_id: id,
  title: `Title ${id}`,
  goal: `Goal ${id}`,
  knowledge,
  decision,
  build: null,
  ...overrides,
});

const buildable = (dependsOn: string[], priorArt?: string): InventionDecision =>
  ({
    kind: "buildable",
    interface: "iface",
    approach: "appr",
    test_plan: "plan",
    estimated_loc: 42,
    depends_on: dependsOn,
    ...(priorArt === undefined ? {} : { prior_art: priorArt }),
  }) as const;

const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });
const built = {
  build_id: 1,
  passed: true,
  attempts: 1,
  files: [file("src/a.ts")],
  test_files: [file("src/a.test.ts")],
  loc: 1,
  test_command: ["x"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
};

describe("briefNodeSection", () => {
  it("gives title, id, goal and knowledge with sources", () => {
    const text = briefNodeSection(node("1.1", buildable([])));
    expect(text).toContain("# Node 1.1: Title 1.1");
    expect(text).toContain("Goal 1.1");
    expect(text).toContain("What it is: a parser");
    expect(text).toContain("What it does: parses text");
    expect(text).toContain("How it works: single pass");
    expect(text).toContain("- derived: RFC 1");
  });

  it("omits how it works when absent and notes missing knowledge", () => {
    const { how_it_works: _drop, ...rest } = knowledge;
    expect(
      briefNodeSection(node("1", null, { knowledge: rest })),
    ).not.toContain("How it works");
    expect(briefNodeSection(node("1", null, { knowledge: null }))).toContain(
      "No knowledge recorded.",
    );
  });
});

describe("briefDecisionSection", () => {
  it("lists buildable fields including prior art and dependencies", () => {
    const text = briefDecisionSection(node("1.1", buildable(["1.2"], "lib x")));
    for (const line of [
      "Kind: buildable",
      "Interface: iface",
      "Approach: appr",
      "Test plan: plan",
      "Estimated lines: 42",
      "Depends on: 1.2",
      "Prior art: lib x",
    ])
      expect(text).toContain(line);
  });

  it("names the planned files and an existing leaf's source", () => {
    const planned = briefDecisionSection(
      node("1.1", {
        ...buildable([]),
        files: ["src/a.ts", "src/b.ts"],
      } as InventionDecision),
    );
    expect(planned).toContain("Planned files: src/a.ts, src/b.ts");
    expect(planned).not.toContain("Existing software");
    const existing = briefDecisionSection(
      node("1.2", {
        ...buildable([]),
        existing: {
          source: {
            kind: "package",
            ecosystem: "npm",
            name: "zod",
            version: "4.1.0",
          },
        },
      } as InventionDecision),
    );
    expect(existing).toMatch(
      /Existing software: .*zod.*4\.1\.0.*; pinned, not built/u,
    );
    expect(existing).not.toContain("Planned files");
  });

  it("lists split, atomic and blocked fields", () => {
    const split: InventionDecision = {
      kind: "split",
      glue: "join",
      depends_on: ["1.1"],
    };
    expect(briefDecisionSection(node("1", split))).toContain("Glue: join");
    expect(briefDecisionSection(node("1", split))).toContain("Depends on: 1.1");
    const fact: InventionDecision = {
      kind: "atomic_fact",
      statement: "S",
      sources: [{ basis: "observed", reference: "r" }],
    };
    expect(briefDecisionSection(node("1", fact))).toContain("Statement: S");
    const blocked: InventionDecision = {
      kind: "blocked",
      constraint: "C",
      unblock_condition: null,
      invariant: true,
      best_achievable: "B",
    };
    const text = briefDecisionSection(node("1", blocked));
    expect(text).toContain("Constraint: C");
    expect(text).toContain("Unblock condition: none");
    expect(text).toContain("Invariant: yes");
    expect(text).toContain("Best achievable: B");
  });

  it("notes a missing decision and a missing prior art", () => {
    expect(briefDecisionSection(node("1", null))).toContain("No decision");
    expect(briefDecisionSection(node("1", buildable([])))).not.toContain(
      "Prior art",
    );
  });
});

describe("briefUpstreamSection", () => {
  const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
    format: "rea.invention-ledger",
    version: 1,
    name: "n",
    revision: 2,
    nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
  });

  it("lists upstream id, title, status and files", () => {
    const dep = node("1.1", buildable([]), { build: built });
    const self = node("1.2", buildable(["1.1"]));
    const ledger = ledgerOf(node("1", { kind: "split", glue: "g" }), dep, self);
    const text = briefUpstreamSection(ledger, inventionStatuses(ledger), self);
    expect(text).toContain("`1.1` Title 1.1 (complete)");
    expect(text).toContain("src/a.ts");
    expect(text).toContain("src/a.test.ts");
  });

  it("says none when there is no upstream and flags unknown ids", () => {
    const self = node("1.2", buildable([]));
    const ledger = ledgerOf(self);
    expect(
      briefUpstreamSection(ledger, inventionStatuses(ledger), self),
    ).toContain("None.");
    const orphan = node("1.2", buildable(["1.1"]));
    const second = ledgerOf(orphan);
    expect(briefUpstreamSection(second, new Map(), orphan)).toContain(
      "`1.1` (missing)",
    );
  });

  it("shows no files recorded for an unbuilt upstream", () => {
    const dep = node("1.1", buildable([]));
    const self = node("1.2", buildable(["1.1"]));
    const root = node("1", { kind: "split", glue: "g" });
    const ledger = ledgerOf(root, dep, self);
    const text = briefUpstreamSection(ledger, inventionStatuses(ledger), self);
    expect(text).toContain("no files recorded");
    expect(text).toContain("(ready_to_build)");
  });

  it("shows a pinned reference path and digest to its dependent builder", () => {
    const sha256 = "a".repeat(64);
    const decision = buildable([]);
    if (decision.kind !== "buildable")
      throw new Error("Expected a buildable leaf.");
    const dep = node("1.1", {
      ...decision,
      existing: { source: { kind: "file", path: "refs/a.h", sha256 } },
    });
    const self = node("1.2", buildable(["1.1"]));
    const ledger = ledgerOf(dep, self);
    expect(briefUpstreamSection(ledger, new Map(), self)).toContain(
      `file refs/a.h sha256 ${sha256}`,
    );
  });
});
