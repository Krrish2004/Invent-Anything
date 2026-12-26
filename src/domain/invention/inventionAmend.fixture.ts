import type { InventionBuildOutcome } from "./inventionBuild.js";
import type { InventionDecisionInput } from "./inventionDecision.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { applyInventionCommand } from "./inventionMethod.js";
import type { InventionCommand } from "./inventionMethod.js";
import { startInvention } from "./inventionUnderstanding.js";

// A small compiler tree for the tests of the amend and of the split in place, made with commands
// only, as an event log makes it.
//   1      split      Compiler
//   1.1    split      Front end
//   1.1.1  buildable  Tokens     plans src/tok.h
//   1.1.2  buildable  Forms      plans src/ir.h; its build adds src/ir.c and tests/test_ir.c
//   1.2    split      Back end
//   1.2.1  buildable  Lowering   plans src/lower.c and depends on 1.1.2; its build adds src/lower_util.c
//   1.2.2  buildable  Assembler  existing software: pinned, never built

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

export const TOKENS = "1.1.1";
export const FORMS = "1.1.2";
export const LOWERING = "1.2.1";
export const ASSEMBLER = "1.2.2";

const knowledge = {
  what_it_is: "a part of a compiler",
  what_it_does: "does its part",
  sources: [{ basis: "observed" as const, reference: "the design note" }],
};

/** A buildable decision that plans the given files; an empty list gives no `files` key. */
export const unit = (
  files: string[],
  depends_on: string[] = [],
  text: Partial<Buildable> = {},
): Buildable => ({
  kind: "buildable",
  interface: "the interface",
  approach: "the approach",
  test_plan: "the test plan",
  estimated_loc: 100,
  depends_on,
  ...(files.length > 0 && { files }),
  ...text,
});

const split = (first: string, second: string): InventionDecisionInput => ({
  kind: "split",
  glue: "The first feeds the second.",
  children: [
    { title: first, goal: `Build the ${first}.` },
    { title: second, goal: `Build the ${second}.` },
  ],
});

// The assembler is existing software: a pinned tool that IA never builds.
const existing: Buildable = {
  ...unit([]),
  estimated_loc: 1,
  existing: {
    source: {
      kind: "tool",
      name: "as",
      version_command: ["as", "--version"],
      version: "2.42",
    },
  },
};

const know = (node_id: string): InventionCommand => ({
  kind: "record_knowledge",
  node_id,
  knowledge,
});
const decide = (
  node_id: string,
  decision: InventionDecisionInput,
): InventionCommand => ({ kind: "decide", node_id, decision });

/** Apply the commands in order; a refusal means the fixture or the test is wrong. */
export const run = (
  ledger: InventionLedger,
  commands: readonly InventionCommand[],
): InventionLedger =>
  commands.reduce((current, command) => {
    const applied = applyInventionCommand(current, command);
    if (!applied.ok) throw new Error(applied.error.message);
    return applied.value;
  }, ledger);

/** The tree with every node decided and nothing built; `forms` is the decision of 1.1.2. */
export const decided = (
  forms: Buildable = unit(["src/ir.h"]),
): InventionLedger =>
  run(startInvention("Compiler", "Compile C to assembly."), [
    know("1"),
    decide("1", split("Front end", "Back end")),
    know("1.1"),
    decide("1.1", split("Tokens", "Forms")),
    know("1.2"),
    decide("1.2", split("Lowering", "Assembler")),
    know(TOKENS),
    decide(TOKENS, unit(["src/tok.h"])),
    know(FORMS),
    decide(FORMS, forms),
    know(LOWERING),
    decide(LOWERING, unit(["src/lower.c"], [FORMS])),
    know(ASSEMBLER),
    decide(ASSEMBLER, existing),
  ]);

const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 10 });

/** A passing build outcome with the given source files and test files. */
export const passing = (
  files: string[],
  tests: string[],
): InventionBuildOutcome => ({
  passed: true,
  files: files.map(file),
  test_files: tests.map(file),
  test_command: ["make", "test"],
  exit_code: 0,
  duration_ms: 1,
});

/** The command that records a build outcome for a node. */
export const record = (
  node_id: string,
  outcome: InventionBuildOutcome,
): InventionCommand => ({ kind: "record_build", node_id, outcome });

/** The decided tree with the builds of its three built leaves recorded, each complete. */
export const built = (forms?: Buildable): InventionLedger =>
  run(decided(forms), [
    record(TOKENS, passing(["src/tok.h"], ["tests/test_tok.c"])),
    record(FORMS, passing(["src/ir.h", "src/ir.c"], ["tests/test_ir.c"])),
    record(
      LOWERING,
      passing(["src/lower.c", "src/lower_util.c"], ["tests/test_lower.c"]),
    ),
  ]);

/** The node of a ledger; a missing one means the test is wrong. */
export const nodeOf = (ledger: InventionLedger, id: string): InventionNode => {
  const node = ledger.nodes[id];
  if (node === undefined) throw new Error(`missing node ${id}`);
  return node;
};
