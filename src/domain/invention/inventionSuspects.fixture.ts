import type { InventionDecisionInput } from "./inventionDecision.js";
import type { InventionLedger } from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { suspectsOf, type SuspectHints } from "./inventionSuspects.js";
import { startInvention } from "./inventionUnderstanding.js";

// Ledgers made with the domain commands, for the tests of inventionSuspects.ts and of failingNodes.

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
/** The decision of a leaf IA builds. */
export const unit = (depends_on: string[] = []) => ({
  kind: "buildable" as const,
  interface: "i",
  approach: "a",
  test_plan: "t",
  estimated_loc: 10,
  depends_on,
});
/** The decision that splits a node into two children with these titles. */
export const split = (left: string, right: string) => ({
  kind: "split" as const,
  glue: "join",
  children: [
    { title: left, goal: `the ${left} part` },
    { title: right, goal: `the ${right} part` },
  ],
});
export const know = (node_id: string): InventionCommand => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
export const decide = (
  node_id: string,
  decision: InventionDecisionInput,
): InventionCommand => ({ kind: "decide", node_id, decision });
const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 10 });
/** A recorded build: it passes unless told otherwise. A leaf must record a file, a split need not. */
export const built = (
  node_id: string,
  recorded: { files?: string[]; tests?: string[]; passed?: boolean } = {},
): InventionCommand => {
  const passed = recorded.passed ?? true;
  return {
    kind: "record_build",
    node_id,
    outcome: {
      passed,
      files: (recorded.files ?? []).map(file),
      test_files: (recorded.tests ?? []).map(file),
      test_command: ["make", "test"],
      exit_code: passed ? 0 : 1,
      duration_ms: 1,
    },
  };
};
/** The ledger after the commands, from a new invention or from the ledger given; a refused command throws. */
export const run = (
  commands: readonly InventionCommand[],
  from: InventionLedger = startInvention("Thing", "make a thing"),
): InventionLedger => {
  let ledger = from;
  for (const command of commands) {
    const result = applyInventionCommand(ledger, command);
    if (!result.ok) throw new Error(result.error.message);
    ledger = result.value;
  }
  return ledger;
};

/**
 * Node 1 joins the leaf 1.1 (the queue) and the split 1.2, which has no test of its own and holds
 * the leaves 1.2.1 (the lexer) and 1.2.2 (the code generator, which depends on 1.1 and was built
 * last). The build of node 1 failed.
 */
export const pipeline = run([
  know("1"),
  decide("1", split("Queue", "Stages")),
  know("1.1"),
  know("1.2"),
  decide("1.1", unit()),
  decide("1.2", {
    ...split("Lexer", "Code generator"),
    integration: "none",
  }),
  know("1.2.1"),
  know("1.2.2"),
  decide("1.2.1", unit()),
  decide("1.2.2", unit(["1.1"])),
  built("1.1", {
    files: ["src/queue.c", "src/queue.h", "tests/test_extra.c"],
    tests: ["tests/test_queue.c"],
  }),
  built("1.2.1", {
    files: ["src/lexer.c"],
    tests: ["tests/test_lexer.c"],
  }),
  built("1.2.2", {
    files: ["src/code-gen.c"],
    tests: ["tests/test_code_gen.c"],
  }),
  built("1", {
    passed: false,
    tests: ["tests/test_pipeline.c"],
  }),
]);

const test_command = ["make", "test"];
/** The three leaves of the pipeline as suspects, without their reasons. */
export const queue = {
  node_id: "1.1",
  title: "Queue",
  files: ["src/queue.c", "src/queue.h"],
  test_files: ["tests/test_queue.c", "tests/test_extra.c"],
  test_command,
};
export const lexer = {
  node_id: "1.2.1",
  title: "Lexer",
  files: ["src/lexer.c"],
  test_files: ["tests/test_lexer.c"],
  test_command,
};
export const codeGen = {
  node_id: "1.2.2",
  title: "Code generator",
  files: ["src/code-gen.c"],
  test_files: ["tests/test_code_gen.c"],
  test_command,
};
/** The reason of a leaf that node 1 joins directly. */
export const JOINED = "joined directly by node 1";

/** The suspects of a node of a ledger: node 1 of the pipeline with a limit of 8 unless told otherwise. */
export const found = (
  hints: Partial<SuspectHints> = {},
  at: { ledger?: InventionLedger; node?: string; limit?: number } = {},
) => {
  const result = suspectsOf(
    at.ledger ?? pipeline,
    at.node ?? "1",
    { output: "", ...hints },
    at.limit ?? 8,
  );
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
/** The ids of the suspects of node 1 of the pipeline, in their order. */
export const idsOf = (hints: Partial<SuspectHints> = {}, limit = 8) =>
  found(hints, { limit }).suspects.map((suspect) => suspect.node_id);
/** The ids of the suspects of node 1 of another ledger. */
export const idsIn = (ledger: InventionLedger): string[] =>
  found({}, { ledger }).suspects.map((suspect) => suspect.node_id);
/** The reasons of one suspect of node 1 of the pipeline; undefined when it is none. */
export const whyOf = (id: string, hints: Partial<SuspectHints>) =>
  found(hints).suspects.find((suspect) => suspect.node_id === id)?.why;
