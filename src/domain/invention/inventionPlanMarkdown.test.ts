import { describe, expect, it } from "vitest";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionPlanMarkdown } from "./inventionPlanMarkdown.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

const knowledge: NonNullable<InventionNode["knowledge"]> = {
  what_it_is: "a part",
  what_it_does: "does work",
  sources: [{ basis: "observed", reference: "test" }],
};

const node = (
  id: string,
  title: string,
  decision: InventionNode["decision"],
  build: InventionNode["build"] = null,
): InventionNode => ({
  node_id: id,
  title,
  goal: `goal ${id}`,
  knowledge,
  decision,
  build,
});

const leaf = (files?: string[]): InventionNode["decision"] => ({
  kind: "buildable",
  interface: "f(): void",
  approach: "plain",
  test_plan: "unit",
  estimated_loc: 40,
  depends_on: [],
  ...(files === undefined ? {} : { files }),
});

const built = (loc: number): InventionNode["build"] => ({
  build_id: 3,
  passed: true,
  attempts: 1,
  files: [{ path: "src/a.ts", sha256: "a".repeat(64), loc }],
  test_files: [{ path: "src/a.test.ts", sha256: "b".repeat(64), loc: 9 }],
  loc,
  test_command: ["t"],
  exit_code: 0,
  duration_ms: 5,
  upstream_build_ids: [],
  mutation: { mutants: 4, killed: 3 },
});

const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "Demo",
  revision: 1,
  nodes: Object.fromEntries(
    [
      node("1", "Root", { kind: "split", glue: "Join\nthe parts" }),
      node("1.1", "Left", leaf(["src/a.ts"]), built(130)),
      node("1.2", "Right side", {
        kind: "split",
        glue: "unused",
        integration: "none",
        depends_on: ["1.1"],
      }),
      node("1.2.1", "Deep", leaf(["src/b.ts", "src/c.ts"])),
    ].map((entry) => [entry.node_id, entry]),
  ),
};

const statuses = new Map<string, InventionNodeStatus>([
  ["1", "waiting"],
  ["1.1", "complete"],
  ["1.2", "waiting"],
  ["1.2.1", "ready_to_build"],
]);

describe("inventionPlanMarkdown", () => {
  it("renders the header, the padded tree and a section per node", () => {
    expect(inventionPlanMarkdown(ledger, statuses)).toBe(
      [
        "# Demo plan",
        "",
        "Goal: goal 1",
        "",
        "Verdict: buildable_now",
        "",
        "## Tree",
        "",
        "```",
        "1      Root        split  Join the parts  waiting",
        "1.1    Left        leaf  src/a.ts  complete",
        "1.2    Right side  split  integration: none  waiting",
        "1.2.1  Deep        leaf  src/b.ts, src/c.ts  ready_to_build",
        "```",
        "",
        "## Nodes",
        "",
        "### 1 Root",
        "",
        "- Goal: goal 1",
        "- What it is: a part",
        "- What it does: does work",
        "- Decision: split",
        "  - Glue: Join\nthe parts",
        "  - Integration: tests",
        "- Depends on: none",
        "- Planned files: none",
        "- Build: waiting, not built",
        "",
        "### 1.1 Left",
        "",
        "- Goal: goal 1.1",
        "- What it is: a part",
        "- What it does: does work",
        "- Decision: buildable, about 40 lines",
        "  - Interface: f(): void",
        "  - Approach: plain",
        "  - Test plan: unit",
        "- Depends on: none",
        "- Files: src/a.ts",
        "- Tests: src/a.test.ts",
        "- Build: complete, passed, 130 lines, spill, mutation 3/4 (0.75)",
        "",
        "### 1.2 Right side",
        "",
        "- Goal: goal 1.2",
        "- What it is: a part",
        "- What it does: does work",
        "- Decision: split",
        "  - Glue: unused",
        "  - Integration: none",
        "- Depends on: 1.1",
        "- Planned files: none",
        "- Build: waiting, not built",
        "",
        "### 1.2.1 Deep",
        "",
        "- Goal: goal 1.2.1",
        "- What it is: a part",
        "- What it does: does work",
        "- Decision: buildable, about 40 lines",
        "  - Interface: f(): void",
        "  - Approach: plain",
        "  - Test plan: unit",
        "- Depends on: none",
        "- Planned files: src/b.ts, src/c.ts",
        "- Build: ready_to_build, not built",
        "",
      ].join("\n"),
    );
  });

  it("marks missing knowledge and decisions", () => {
    const empty: InventionLedger = {
      ...ledger,
      nodes: {
        "1": { ...node("1", "Only", null), knowledge: null },
      },
    };
    const text = inventionPlanMarkdown(empty, new Map());
    expect(text).toContain("- Knowledge: not recorded");
    expect(text).toContain("- Decision: not made");
    expect(text).toContain("1  Only  leaf  -  needs_knowledge");
  });
});
