import { describe, expect, it } from "vitest";
import {
  INVENTION_MAX_NODES,
  type InventionLedger,
  type InventionNode,
} from "./inventionLedger.js";
import { NESTED_ADVICE_NODES, nestedSection } from "./inventionNestedBrief.js";

// The planner section. The decision line, the guidance and the upstream line are tested in
// inventionNestedBriefTexts.test.ts.

const knowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
// Nodes are plain objects cast to the node type, so this file type-checks whether or not the
// source union already has the `invention` member. No test here needs a request applied.
const node = (
  id: string,
  decision: object | null,
  title = `T${id}`,
): InventionNode =>
  ({
    node_id: id,
    title,
    goal: "g",
    knowledge,
    decision,
    build: null,
  }) as unknown as InventionNode;
const split = (id: string): InventionNode =>
  node(id, { kind: "split", glue: "g", integration: "none" });
const open = (id: string): InventionNode => node(id, null);
const unit = (face: string) => ({
  kind: "buildable",
  interface: face,
  approach: "a",
  test_plan: "t",
  estimated_loc: 5,
  depends_on: [],
});
const leaf = (id: string): InventionNode =>
  node(id, { ...unit("api()"), files: [`src/n${id}.c`] });
interface NestedOptions {
  readonly face?: string;
  readonly title?: string;
}
const nested = (
  id: string,
  path: string,
  options: NestedOptions = {},
): InventionNode => {
  const source = { kind: "invention", path, runner: "c" };
  const decision = { ...unit(options.face ?? "api()"), existing: { source } };
  return node(id, decision, options.title);
};
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
/** The first `count` ids of a full binary tree, level by level. */
const treeIds = (count: number): string[] => {
  const ids = ["1"];
  for (let at = 0; ids.length < count; at += 1) {
    const parent = ids[at]!;
    ids.push(`${parent}.1`, `${parent}.2`);
  }
  return ids.slice(0, count);
};
/** The rows of the list of nested inventions: the lines that start with a node id. */
const rows = (text: string): string[] =>
  text.split("\n").filter((line) => /^- 1[. ]/u.test(line));

const plain = ledgerOf(split("1"), leaf("1.1"), open("1.2"));
const kernel = ledgerOf(
  split("1"),
  split("1.1"),
  nested("1.1.1", "mm", {
    title: "Memory manager",
    face: "mm/src/pfa.h: pfa_alloc(void)",
  }),
  open("1.1.2"),
  nested("1.2", "./drivers/gpu/", { title: "GPU driver" }),
);
const MM_ROW =
  "- 1.1.1 Memory manager, folder mm/: mm/src/pfa.h: pfa_alloc(void)";

describe("nestedSection", () => {
  it("is empty with no offer and no nested leaf", () => {
    const runner = ["make", "test"];
    expect(nestedSection(plain, "1.2")).toBe("");
    expect(nestedSection(plain, "1.2", { offer: false })).toBe("");
    expect(nestedSection(plain, "1.2", { runner })).toBe("");
  });

  it("says when and how to decide a nested invention when the request offers it", () => {
    const text = nestedSection(plain, "1.2", { offer: true });
    expect(text.startsWith("## Nested inventions\n\n")).toBe(true);
    for (const phrase of [
      "more than about 30 leaves (about 2,000 lines)",
      "self-contained subsystem",
      "the goal explicitly calls out, whatever its size",
      '"existing": { "source": { "kind": "invention", "path": "...", "runner": "..." } }',
      "path is a new folder of this workspace",
      "runner is its kind of project: node, python, c or kernel",
      "Give no files and an empty depends_on",
      "Its interface is the contract: name the files, functions and types",
      "with paths from the root of this workspace",
      "it cannot use files of this tree or of another nested invention",
      "(a port header it owns, or callbacks)",
      "Its own tests supply simple versions",
      "a leaf of this tree joins it to the rest",
      "lists its node id in depends_on and names its files by path",
    ])
      expect(text).toContain(phrase);
    expect(text).not.toContain("decided earlier");
    expect(text).not.toContain("This tree holds");
    expect(text).not.toContain("#include");
    expect(text).not.toContain("\n\n\n");
  });

  it("shows the section without an offer once the ledger holds a nested leaf", () => {
    const text = nestedSection(kernel, "1.1.2");
    expect(text).toContain("## Nested inventions");
    expect(text).toContain("the goal explicitly calls out, whatever its size");
    expect(nestedSection(kernel, "1.1.2", { offer: true })).toBe(text);
    // The only nested leaf comes later in the tree: the section is shown, with no list.
    const later = ledgerOf(split("1"), open("1.1"), nested("1.2", "mm"));
    expect(nestedSection(later, "1.1")).toBe(
      nestedSection(plain, "1.2", { offer: true }),
    );
  });

  it("lists only the nested inventions that come earlier in the tree", () => {
    const text = nestedSection(kernel, "1.1.2");
    expect(text).toContain("Nested inventions decided earlier in this tree:");
    expect(rows(text)).toEqual([MM_ROW]);
    expect(text).not.toContain("drivers/gpu");
    expect(rows(nestedSection(kernel, "1"))).toEqual([
      MM_ROW,
      "- 1.2 GPU driver, folder drivers/gpu/: api()",
    ]);
    expect(nestedSection(kernel, "1.1.1")).not.toContain("decided earlier");
    expect(rows(nestedSection(kernel, "1.1.1"))).toEqual([]);
  });

  it("shows the first 300 characters of an interface on one line and marks the cut", () => {
    const rowWith = (face: string): string | undefined => {
      const ledger = ledgerOf(
        split("1"),
        nested("1.1", "mm", { face }),
        open("1.2"),
      );
      return rows(nestedSection(ledger, "1.2"))[0];
    };
    const prefix = "- 1.1 T1.1, folder mm/: ";
    expect(rowWith(`first\n  second ${"x".repeat(400)}`)).toBe(
      `${prefix}first second ${"x".repeat(287)}...`,
    );
    expect(rowWith("y".repeat(300))).toBe(`${prefix}${"y".repeat(300)}`);
    // A character outside the basic plane counts once and is never cut in half.
    expect(rowWith(`${"z".repeat(299)}\u{1F600}tail`)).toBe(
      `${prefix}${"z".repeat(299)}\u{1F600}...`,
    );
  });

  it("advises nested inventions from 400 nodes on, and not at 399", () => {
    const sized = (count: number): string => {
      const nodes = treeIds(count).map((id) => split(id));
      return nestedSection(ledgerOf(...nodes), "1", { offer: true });
    };
    expect(NESTED_ADVICE_NODES).toBe(400);
    expect(sized(400)).toContain(
      `This tree holds 400 nodes and one tree can hold at most ${INVENTION_MAX_NODES}. Prefer nested inventions for the subsystems that are left.`,
    );
    expect(sized(399)).not.toContain("This tree holds");
    expect(sized(399)).not.toContain("Prefer nested inventions");
  });

  it("adds the C sentences only for a make runner", () => {
    const withRunner = (runner: readonly string[]): string =>
      nestedSection(plain, "1.2", { offer: true, runner });
    for (const runner of [
      ["make", "test"],
      ["make", "boot", "TEST=x"],
    ]) {
      const text = withRunner(runner);
      expect(text).toContain('#include "../mm/src/pfa.h"');
      expect(text).toContain("one or two folders below the root");
      expect(text).toContain("drivers/ sources except arch/boot.S");
      expect(text).toContain("Prefix every global");
      expect(text).toContain("uses runner kernel for hardware code");
    }
    expect(withRunner(["npm", "test", "--"])).not.toContain("#include");
    expect(withRunner(["npm", "run", "make"])).not.toContain("Makefile");
    expect(withRunner([])).not.toContain("Makefile");
    expect(nestedSection(plain, "1.2", { offer: true })).not.toContain(
      "Makefile",
    );
  });

  it("puts the list, the size advice and the C sentences after the rules, in that order", () => {
    const ids = treeIds(NESTED_ADVICE_NODES + 1);
    const nodes = ids.map((id, at) =>
      at === ids.length - 1 ? nested(id, "mm") : split(id),
    );
    const text = nestedSection(ledgerOf(...nodes), "1", {
      runner: ["make", "test"],
    });
    const found = [
      "## Nested inventions",
      "- When:",
      "- How:",
      "- Self-contained:",
      "- Use:",
      "Nested inventions decided earlier in this tree:",
      `This tree holds ${ids.length} nodes`,
      "The scaffolded Makefile discovers a part",
    ].map((part) => text.indexOf(part));
    expect(found.every((index) => index >= 0)).toBe(true);
    expect(found).toEqual(found.toSorted((a, b) => a - b));
    expect(rows(text)).toHaveLength(1);
    expect(text).not.toContain("\n\n\n");
  });
});
