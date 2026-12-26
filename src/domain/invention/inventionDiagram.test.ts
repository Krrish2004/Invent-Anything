import { describe, expect, it } from "vitest";
import { inventionDiagram } from "./inventionDiagram.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";

const source = { basis: "observed", reference: "test" } as const;
const knowledge = { what_it_is: "a", what_it_does: "b", sources: [source] };

const node = (
  id: string,
  title: string,
  decision: InventionNode["decision"],
  known: InventionNode["knowledge"] = knowledge,
): InventionNode => ({
  node_id: id,
  title,
  goal: "g",
  knowledge: known,
  decision,
  build: null,
});

const buildable = (dependsOn: string[]): InventionNode["decision"] => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on: dependsOn,
});

const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const render = (ledger: InventionLedger): string =>
  inventionDiagram(ledger, inventionStatuses(ledger));

describe("inventionDiagram", () => {
  it("pins the exact text of a three-node tree with one dependency", () => {
    const ledger = ledgerOf(
      node("1", "Root", { kind: "split", glue: "g" }),
      node("1.1", "Left", buildable([])),
      node("1.2", "Right", buildable(["1.1"])),
    );
    expect(render(ledger)).toBe(
      [
        "flowchart TD",
        '  n1["1 Root"]',
        '  n1_1["1.1 Left"]',
        '  n1_2["1.2 Right"]',
        "  n1 --> n1_1",
        "  n1 --> n1_2",
        "  n1_1 -.-> n1_2",
        "  classDef needs_knowledge fill:#fde68a,stroke:#b45309,color:#000",
        "  classDef needs_decision fill:#fed7aa,stroke:#c2410c,color:#000",
        "  classDef needs_resolution fill:#fbcfe8,stroke:#be185d,color:#000",
        "  classDef blocked fill:#fecaca,stroke:#b91c1c,color:#000",
        "  classDef waiting fill:#e5e7eb,stroke:#6b7280,color:#000",
        "  classDef ready_to_build fill:#bfdbfe,stroke:#1d4ed8,color:#000",
        "  classDef stale fill:#fef3c7,stroke:#d97706,color:#000,stroke-dasharray:4 2",
        "  classDef complete fill:#bbf7d0,stroke:#15803d,color:#000",
        "  class n1,n1_2 waiting",
        "  class n1_1 ready_to_build",
        "",
      ].join("\n"),
    );
  });

  it("replaces double quotes and cuts titles to 60 characters", () => {
    const ledger = ledgerOf(
      node("1", `say "hi"\nnow ${"x".repeat(100)}`, null, null),
    );
    const line = render(ledger).split("\n")[1];
    expect(line).toBe(`  n1["1 say 'hi' now ${"x".repeat(60 - 13)}"]`);
  });

  it("emits split depends_on edges and skips unknown targets", () => {
    const ledger = ledgerOf(
      node("1", "R", { kind: "split", glue: "g", depends_on: ["1.1", "1.9"] }),
      node("1.1", "A", null, null),
    );
    const text = render(ledger);
    expect(text).toContain("  n1_1 -.-> n1");
    expect(text).not.toContain("n1_9");
  });

  it("is deterministic and orders nodes in pre-order", () => {
    const ledger = ledgerOf(
      node("1.2", "B", null, null),
      node("1", "R", { kind: "split", glue: "g" }),
      node("1.1", "A", null, null),
    );
    expect(render(ledger)).toBe(render(ledger));
    const lines = render(ledger).split("\n");
    expect(lines.slice(1, 4)).toEqual([
      '  n1["1 R"]',
      '  n1_1["1.1 A"]',
      '  n1_2["1.2 B"]',
    ]);
  });

  it("colors a contingent blocked node as needs_resolution", () => {
    const ledger = ledgerOf(
      node("1", "R", {
        kind: "blocked",
        constraint: "c",
        unblock_condition: null,
      }),
    );
    expect(render(ledger)).toContain("  class n1 needs_resolution");
  });

  it("defaults a node missing from statuses to needs_knowledge", () => {
    const ledger = ledgerOf(node("1", "R", null, null));
    expect(inventionDiagram(ledger, new Map())).toContain(
      "  class n1 needs_knowledge",
    );
  });
});

describe("inventionDiagram stale", () => {
  it("defines and applies the stale class", () => {
    const ledger = ledgerOf(
      node("1", "root", { kind: "split", glue: "g" }),
      node("1.1", "a", buildable([])),
      node("1.2", "b", buildable([])),
    );
    const base = inventionStatuses(ledger);
    const statuses = new Map(base);
    statuses.set("1.1", "stale");
    const text = inventionDiagram(ledger, statuses);
    expect(text).toContain("  classDef stale ");
    expect(text).toContain("  class n1_1 stale");
  });
});
