import { describe, expect, it } from "vitest";

import { endToEndGaps } from "./inventionEndToEnd.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";

const buildable = (depends_on: string[] = []): InventionDecision => ({
  kind: "buildable",
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
const split = (integration?: "none" | "tests"): InventionDecision => ({
  kind: "split",
  glue: "g",
  ...(integration !== undefined && { integration }),
});
const node = (node_id: string, title: string, decision: InventionDecision) =>
  ({
    node_id,
    title,
    goal: "g",
    knowledge: null,
    decision,
    build: null,
  }) as InventionNode;
const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

describe("endToEndGaps", () => {
  it("names a top split whose second part depends on its first without integration tests", () => {
    const gaps = endToEndGaps(
      ledgerOf(
        node("1", "Compiler", split()),
        node("1.1", "Front end", buildable()),
        node("1.2", "Back end", buildable(["1.1"])),
      ),
    );
    expect(gaps).toEqual([
      'Split 1 ("Compiler") runs Back end on top of Front end, but nothing tests the two together; set its integration to "tests" (decide kind "integration") and give it an end-to-end test, ideally ia invention-diff against a reference.',
    ]);
  });

  it("sees a dependency from deep in the second part into the first part", () => {
    const gaps = endToEndGaps(
      ledgerOf(
        node("1", "Compiler", split("none")),
        node("1.1", "Front end", split()),
        node("1.1.1", "Lexer", buildable()),
        node("1.1.2", "Parser", buildable(["1.1.1"])),
        node("1.2", "Back end", split()),
        node("1.2.1", "Checker", buildable(["1.1.2"])),
        node("1.2.2", "Codegen", buildable(["1.2.1"])),
      ),
    );
    // Splits 1, 1.1 and 1.2 are all sequential; the root and its children are checked.
    expect(gaps.map((gap) => gap.slice(0, 9))).toEqual([
      "Split 1 (",
      "Split 1.1",
      "Split 1.2",
    ]);
  });

  it("is silent for splits with integration tests, independent parts, or deeper splits", () => {
    expect(
      endToEndGaps(
        ledgerOf(
          node("1", "Tool", split("tests")),
          node("1.1", "A", buildable()),
          node("1.2", "B", buildable(["1.1"])),
        ),
      ),
    ).toEqual([]);
    expect(
      endToEndGaps(
        ledgerOf(
          node("1", "Tool", split()),
          node("1.1", "A", buildable()),
          node("1.2", "B", buildable()),
        ),
      ),
    ).toEqual([]);
    expect(
      endToEndGaps(
        ledgerOf(
          node("1", "Tool", split("tests")),
          node("1.1", "A", split("tests")),
          node("1.1.1", "Deep", split()),
          node("1.1.1.1", "X", buildable()),
          node("1.1.1.2", "Y", buildable(["1.1.1.1"])),
          node("1.2", "B", buildable()),
        ),
      ),
    ).toEqual([]);
  });

  const diffSplit = (command: string[]): InventionDecision => ({
    kind: "split",
    glue: "g",
    integration: "tests",
    test_command: command,
  });
  const tree = (rootDecision: InventionDecision) =>
    ledgerOf(
      node("1", "Root", rootDecision),
      node("1.1", "A", buildable()),
      node("1.2", "B", split()),
      node("1.2.1", "B1", buildable()),
      node("1.2.2", "B2", buildable(["1.2.1"])),
    );

  it("treats an ancestor split's invention-diff test command as the end-to-end test", () => {
    const command = ["/usr/bin/node", "scripts/ia.mjs", "invention-diff"];
    expect(endToEndGaps(tree(diffSplit(command)))).toEqual([]);
    expect(endToEndGaps(tree(diffSplit(["scripts/invention-diff"])))).toEqual(
      [],
    );
  });

  it("still reports the gap when the ancestor's tests do not run invention-diff", () => {
    const gaps = endToEndGaps(tree(diffSplit(["npm", "test"])));
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toContain("Split 1.2");
  });

  const withDependent = (decision: Partial<InventionDecision>) =>
    ledgerOf(
      node("1", "Root", diffSplit(["npm", "test"])),
      node("1.1", "A", buildable()),
      node("1.2", "Ring buffer and end-to-end test", split()),
      node("1.2.1", "Ring core", buildable()),
      node("1.2.2", "Ring bulk I/O and end-to-end test", {
        ...buildable(["1.2.1"]),
        ...decision,
      } as InventionDecision),
    );

  it("treats a dependent leaf that plans its own end-to-end test file as the end-to-end test", () => {
    for (const file of [
      "tests/test_e2e.c",
      "test/e2e.test.mjs",
      "tests/test_end_to_end.py",
      "test/integration.test.ts",
    ])
      expect(
        endToEndGaps(withDependent({ files: ["src/ring_bulk.c", file] })),
      ).toEqual([]);
    expect(
      endToEndGaps(
        withDependent({ test_command: ["node", "ia.mjs", "invention-diff"] }),
      ),
    ).toEqual([]);
  });

  it("still reports the gap when the dependent leaf plans only unit tests", () => {
    for (const file of ["tests/test_ring_bulk.c", "test/integrate_x.test.mjs"])
      expect(
        endToEndGaps(withDependent({ files: ["src/ring_bulk.c", file] })),
      ).toHaveLength(1);
  });

  it("ignores an invention-diff command on a split without integration tests", () => {
    const gaps = endToEndGaps(
      tree({
        kind: "split",
        glue: "g",
        integration: "none",
        test_command: ["invention-diff"],
      }),
    );
    expect(gaps).toHaveLength(1);
  });
});

describe("endToEndGaps with the child-tests-only report", () => {
  const part = (stem: string, after: string[] = []): InventionDecision => ({
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: after,
    files: [`src/${stem}.mjs`, `test/${stem}.test.mjs`],
  });
  const tree = (rootCommand: string[], second = "b2") =>
    ledgerOf(
      node("1", "Root", {
        kind: "split",
        glue: "g",
        integration: "tests",
        test_command: rootCommand,
      }),
      node("1.1", "A", buildable()),
      node("1.2", "B", split()),
      node("1.2.1", "B1", part("b1")),
      node("1.2.2", "B2", part(second, ["1.2.1"])),
    );
  const ownGap =
    'Split 1.2 ("B") runs B2 on top of B1, but nothing tests the two together; set its integration to "tests" (decide kind "integration") and give it an end-to-end test, ideally ia invention-diff against a reference.';

  it("appends the child-tests-only lines after its own gaps", () => {
    const rerun = ["npm", "test", "test/b1.test.mjs", "test/b2.test.mjs"];
    expect(endToEndGaps(tree(rerun))).toEqual([
      ownGap,
      "Split 1's integration test only reruns its children's own tests, so it checks nothing new; give it a test that runs its parts together.",
    ]);
  });

  it("appends nothing for a split whose command names a test of its own", () => {
    const whole = ["npm", "test", "--", "test/whole.test.mjs"];
    expect(endToEndGaps(tree(whole))).toEqual([ownGap]);
  });

  it("is silent when the root runs the end-to-end test file a dependent leaf plans", () => {
    // One name rule serves both reports: test/e2e.test.mjs is B2's end-to-end test and the root's.
    const whole = ["node", "--test", "test/e2e.test.mjs"];
    expect(endToEndGaps(tree(whole, "e2e"))).toEqual([]);
  });
});
