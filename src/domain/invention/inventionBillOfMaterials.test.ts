import { describe, expect, it } from "vitest";
import {
  billOfMaterials,
  bomCells,
  bomMarkdown,
} from "./inventionBillOfMaterials.js";
import { inventionHtml } from "./inventionHtml.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { inventionPlanMarkdown } from "./inventionPlanMarkdown.js";
import { inventionReport } from "./inventionReport.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

const know = { what_it_is: "x", what_it_does: "y", sources: [] };
const node = (id: string, decision: unknown, extra = {}): InventionNode =>
  ({
    node_id: id,
    title: id === "1" ? "root" : id === "1.1" ? "Existing software" : `n ${id}`,
    goal: "g",
    knowledge: know,
    decision,
    build: null,
    ...extra,
  }) as unknown as InventionNode;
const lib = (name: string, license?: string) => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 1,
  depends_on: [],
  existing: {
    source: { kind: "package", ecosystem: "npm", name, version: "1.0.0" },
    ...(license === undefined ? {} : { license }),
  },
});
const pin = { digest: "b".repeat(64), detail: "d" };
const ledger = (pinned: boolean): InventionLedger =>
  ({
    name: "proj",
    revision: 1,
    nodes: {
      "1": node("1", {
        kind: "split",
        glue: "g",
        integration: "none",
        children: [],
      }),
      "1.1": node("1.1", {
        kind: "split",
        glue: "g",
        integration: "none",
        children: [],
      }),
      "1.1.1": node(
        "1.1.1",
        lib("a<b>", "MIT"),
        pinned
          ? { build: { passed: true, pin, files: [], test_files: [], loc: 0 } }
          : {},
      ),
      "1.1.2": node("1.1.2", lib("zed")),
      "1.2": node("1.2", {
        kind: "split",
        glue: "g",
        integration: "none",
        children: [],
      }),
      "1.2.1": node("1.2.1", {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: 5,
        depends_on: ["1.1.1"],
      }),
      "1.2.2": node("1.2.2", {
        kind: "buildable",
        interface: "i",
        approach: "a",
        test_plan: "t",
        estimated_loc: 5,
        depends_on: ["1.1"],
      }),
    },
  }) as unknown as InventionLedger;
const statuses = (pinned: boolean) =>
  new Map<string, InventionNodeStatus>([
    ["1.1.1", pinned ? "complete" : "ready_to_build"],
  ]);

describe("billOfMaterials", () => {
  it("lists existing leaves in pre-order with dependents via ancestors", () => {
    const rows = billOfMaterials(ledger(true), statuses(true));
    expect(rows.map((r) => r.node_id)).toEqual(["1.1.1", "1.1.2"]);
    expect(rows[0]).toMatchObject({
      pinned: true,
      license: "MIT",
      dependents: ["1.2.1", "1.2.2"],
    });
    expect(rows[1]).toMatchObject({ pinned: false, dependents: ["1.2.2"] });
    expect(rows[1]?.license).toBeUndefined();
  });

  it("is unpinned until the pin build completes", () => {
    expect(billOfMaterials(ledger(false), statuses(false))[0]?.pinned).toBe(
      false,
    );
  });

  it("renders cells for each source kind", () => {
    const row = { pinned: false, dependents: [] };
    expect(
      bomCells({
        ...row,
        node_id: "1",
        source: { kind: "git", url: "u", rev: "r".repeat(40) },
      })[0],
    ).toBe("git");
    expect(
      bomCells({
        ...row,
        node_id: "1",
        source: { kind: "image", ref: "i", digest: "sha256:x" } as never,
      })[1],
    ).toBe("i");
    expect(
      bomCells({
        ...row,
        node_id: "1",
        source: { kind: "file", path: "boot/k.img", sha256: "c".repeat(64) },
      }).slice(0, 3),
    ).toEqual(["file", "boot/k.img", "c".repeat(64)]);
  });

  it("appears in the plan, report and escaped html only with existing leaves", () => {
    const s = statuses(true);
    const l = ledger(true);
    expect(inventionPlanMarkdown(l, s)).toContain("## Bill of materials");
    expect(inventionReport(l, s)).toContain("## Bill of materials");
    const html = inventionHtml(l, s);
    expect(html).toContain("Bill of materials");
    expect(html).toContain("a&lt;b&gt;");
    expect(html).not.toContain("<script");
    expect(bomMarkdown([])).toEqual([]);
    const bare = { ...l, nodes: { "1": l.nodes["1"] } } as InventionLedger;
    expect(inventionPlanMarkdown(bare, new Map())).not.toContain(
      "Bill of materials",
    );
    expect(inventionReport(bare, new Map())).not.toContain("Bill of materials");
    expect(inventionHtml(bare, new Map())).not.toContain("Bill of materials");
  });
});

const dependsDecision = (kind: string, depends_on: string[]) =>
  kind === "split"
    ? { kind, glue: "g", integration: "none", children: [], depends_on }
    : kind === "buildable"
      ? {
          kind,
          interface: "i",
          approach: "a",
          test_plan: "t",
          estimated_loc: 5,
          depends_on,
        }
      : { kind, depends_on };

const dependentsOf = (specs: Record<string, [string, string[]]>): string[] => {
  const nodes: Record<string, InventionNode> = {
    "1": node("1", dependsDecision("split", [])),
    "1.1": node("1.1", dependsDecision("split", [])),
    "1.1.1": node("1.1.1", lib("a")),
  };
  for (const [id, [kind, deps]] of Object.entries(specs))
    nodes[id] = node(id, dependsDecision(kind, deps));
  const full = { name: "p", revision: 1, nodes } as unknown as InventionLedger;
  return billOfMaterials(full, new Map())[0]?.dependents ?? [];
};

describe("billOfMaterials dependents rule", () => {
  it("counts a split node that depends on the leaf", () => {
    expect(dependentsOf({ "1.2": ["split", ["1.1.1"]] })).toEqual(["1.2"]);
  });

  it("counts a split node that depends on the ancestor split", () => {
    expect(dependentsOf({ "1.2": ["split", ["1.1"]] })).toEqual(["1.2"]);
  });

  it("counts a buildable node that depends on the leaf", () => {
    expect(dependentsOf({ "1.2": ["buildable", ["1.1.1"]] })).toEqual(["1.2"]);
  });

  it("never counts a node with another decision kind", () => {
    expect(
      dependentsOf({
        "1.2": ["atomic_fact", ["1.1.1"]],
        "1.3": ["atomic_fact", ["1.1"]],
      }),
    ).toEqual([]);
  });

  it("never counts a node that depends on something else", () => {
    expect(dependentsOf({ "1.2": ["split", ["1.3"]] })).toEqual([]);
  });

  it("orders dependents by id segments, a prefix before its extensions", () => {
    const dep = (id: string): [string, [string, string[]]] => [
      id,
      ["buildable", ["1.1.1"]],
    ];
    const ids = ["1.2.2", "1.2.1.2", "1.2.1.1", "1.2.1", "1.2", "1.1.2"];
    expect(dependentsOf(Object.fromEntries(ids.map(dep)))).toEqual([
      "1.1.2",
      "1.2",
      "1.2.1",
      "1.2.1.1",
      "1.2.1.2",
      "1.2.2",
    ]);
  });
});
