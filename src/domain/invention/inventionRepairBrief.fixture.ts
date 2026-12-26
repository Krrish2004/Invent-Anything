import type { InventionNode } from "./inventionLedger.js";
import { repairBrief } from "./inventionRepairBrief.js";
import type {
  RepairFailure,
  RepairSuspect,
  RepairTarget,
} from "./inventionRepairRequests.js";

// A failing kernel node with one suspect, for the tests of inventionRepairBrief.ts.

export const queue: RepairSuspect = {
  node_id: "1.1",
  title: "Queue",
  files: ["src/queue.c", "src/queue.h"],
  test_files: ["tests/test_queue.c"],
  test_command: ["make", "test"],
  why: ["the output names src/queue.c", "joined directly by node 1"],
};
/** A suspect with nothing but a source file: no test, no command, no reason. */
export const lexer: RepairSuspect = {
  node_id: "1.2.1",
  title: "Lexer",
  files: ["src/lexer.c"],
  test_files: [],
  why: [],
};
/** The repair of node 1, whose boot test fails; one suspect, nothing omitted, the red check on. */
export const targetOf = (over: Partial<RepairTarget> = {}): RepairTarget => ({
  workspace: "/work/space",
  node_id: "1",
  failure: {
    command: ["make", "boot", "TEST=all"],
    output: "boot_all: FAIL\nsrc/queue.c:12: bad length\n",
  },
  suspects: [queue],
  omitted: 0,
  nested: [],
  test_files: ["tests/boot_all.c"],
  require_red: true,
  timeout_ms: 300_000,
  ...over,
});
/** A failure of `make test` that printed the output. */
export const failed = (output: string): RepairFailure => ({
  command: ["make", "test"],
  output,
});
/** The failing node: a split. */
export const node: InventionNode = {
  node_id: "1",
  title: "Kernel",
  goal: "Boot and print ready.",
  knowledge: null,
  decision: {
    kind: "split",
    glue: "kmain starts the queue, then the lexer.",
  },
  build: null,
};
/** The brief of the repair of node 1 with some fields of the target replaced. */
export const brief = (over: Partial<RepairTarget> = {}): string =>
  repairBrief(targetOf(over), node);

/** The rule that demands a failing test before a fix. */
export const RED_RULE =
  "- Before you fix a leaf, add a test to its test file that fails for the same reason as the command. IA runs your new tests against the old code and refuses a change whose tests do not fail there.";
