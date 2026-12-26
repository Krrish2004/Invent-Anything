import { changeInWorkspace } from "./InventionLedgerCommits.js";

// The invention tree the fake workspace of the repair tests is built from: node 1 over 1.1, the
// failing split with integration tests over the leaves 1.1.1 `a.ts` and 1.1.2 `b.ts`, and 1.2, an
// atomic fact. The workspace itself is in InventionRepairLeaf.fixture.ts.

type Command = Parameters<typeof changeInWorkspace>[2];

const sources = [{ basis: "observed" as const, reference: "r" }];
const knowledge = { what_it_is: "x", what_it_does: "y", sources };
const know = (node_id: string): Command => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const leaf = (node_id: string, files: string[]): Command => ({
  kind: "decide",
  node_id,
  decision: {
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files,
  },
});
const fact = (node_id: string): Command => ({
  kind: "decide",
  node_id,
  decision: { kind: "atomic_fact", statement: "holds", sources },
});

/** The test commands the builds of the fixture record. */
export const GLUE_COMMAND = ["vitest", "run", "glue.test.ts"];
export const A_COMMAND = ["vitest", "run", "a.test.ts"];
export const B_COMMAND = ["vitest", "run", "b.test.ts"];

/** The tree, as the ledger commands that build it. */
export const TREE: Command[] = [
  know("1"),
  {
    kind: "decide",
    node_id: "1",
    decision: {
      kind: "split",
      glue: "join",
      integration: "none",
      children: [
        { title: "Failing part", goal: "join the leaves" },
        { title: "Aside", goal: "hold a fact" },
      ],
    },
  },
  know("1.1"),
  {
    kind: "decide",
    node_id: "1.1",
    decision: {
      kind: "split",
      glue: "join",
      integration: "tests",
      test_command: GLUE_COMMAND,
      children: [
        { title: "Reader", goal: "read" },
        { title: "Writer", goal: "write" },
      ],
    },
  },
  know("1.1.1"),
  leaf("1.1.1", ["a.ts"]),
  know("1.1.2"),
  leaf("1.1.2", ["b.ts"]),
  know("1.2"),
  fact("1.2"),
];
