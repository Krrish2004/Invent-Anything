import { describe, expect, it } from "vitest";
import {
  amendDecisionSchema,
  amendGuard,
  amendNode,
} from "./inventionAmend.js";
import type { InventionAmendInput } from "./inventionAmend.js";
import {
  ASSEMBLER,
  FORMS,
  LOWERING,
  TOKENS,
  built,
  decided,
  nodeOf,
  passing,
  record,
  run,
  unit,
} from "./inventionAmend.fixture.js";
import { inventionLedgerSchema } from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

type Change = Omit<Partial<InventionAmendInput>, "kind" | "reason">;

const full = {
  kind: "amend",
  reason: "The back end needs one more operand kind.",
  interface: "struct ir_operand gains IR_OPERAND_LABEL",
  approach: "One more case in every switch over the operand kind.",
  test_plan: "A label operand prints and compares.",
  estimated_loc: 110,
  test_command: ["make", "test"],
  add_files: ["src/label.c"],
  add_depends_on: [TOKENS],
};

/** A parsed amend, as a decide request carries it: the schema fills `rebuild`. */
const amendOf = (change: Change): InventionAmendInput =>
  amendDecisionSchema.parse({ kind: "amend", reason: "r", ...change });
const amend = (ledger: InventionLedger, id: string, change: Change) =>
  amendNode(ledger, nodeOf(ledger, id), amendOf(change));
const amended = (ledger: InventionLedger, id: string, change: Change) => {
  const result = amend(ledger, id, change);
  if (!result.ok) throw new Error(result.error.message);
  expect(inventionLedgerProblems(result.value)).toEqual([]);
  expect(inventionLedgerSchema.safeParse(result.value).success).toBe(true);
  expect(result.value.revision).toBe(ledger.revision + 1);
  return result.value;
};
const refusal = (ledger: InventionLedger, id: string, change: Change) => {
  const before = structuredClone(ledger);
  const result = amend(ledger, id, change);
  expect(ledger).toEqual(before);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
};
const guard = (ledger: InventionLedger, id: string, change: Change) =>
  amendGuard(id, amendOf(change))(ledger);

describe("amendDecisionSchema", () => {
  const parses = (value: unknown) =>
    amendDecisionSchema.safeParse(value).success;

  it("parses a full example and rebuilds unless told not to", () => {
    const parsed = amendDecisionSchema.parse(full);
    expect(parsed).toEqual({ ...full, rebuild: true });
    const kept = amendDecisionSchema.parse({ ...full, rebuild: false });
    expect(kept.rebuild).toBe(false);
    const least = amendDecisionSchema.parse({ kind: "amend", reason: "r" });
    expect(least).toEqual({ kind: "amend", reason: "r", rebuild: true });
  });

  it("refuses an unknown key, a missing reason and values out of range", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => `src/f${index}.c`);
    expect(parses({ ...full, files: ["src/a.c"] })).toBe(false);
    expect(parses({ ...full, depends_on: [TOKENS] })).toBe(false);
    expect(parses({ kind: "amend", interface: "i" })).toBe(false);
    expect(parses({ ...full, reason: " " })).toBe(false);
    expect(parses({ ...full, estimated_loc: 121 })).toBe(false);
    expect(parses({ ...full, add_files: [] })).toBe(false);
    expect(parses({ ...full, add_files: many(16) })).toBe(true);
    expect(parses({ ...full, add_files: many(17) })).toBe(false);
    expect(parses({ ...full, add_depends_on: [] })).toBe(false);
    expect(parses({ ...full, add_depends_on: ["forms"] })).toBe(false);
    expect(parses({ ...full, test_command: [] })).toBe(false);
  });
});

describe("amendNode", () => {
  it("replaces each given field and keeps the others, the knowledge and the build", () => {
    const ledger = built();
    const before = nodeOf(ledger, FORMS);
    const changes: Change[] = [
      { interface: full.interface },
      { approach: full.approach },
      { test_plan: full.test_plan },
      { estimated_loc: full.estimated_loc },
      { test_command: full.test_command },
    ];
    for (const change of changes) {
      const after = amended(ledger, FORMS, { ...change, rebuild: false });
      expect(nodeOf(after, FORMS)).toEqual({
        ...before,
        decision: { ...before.decision, ...change },
      });
    }
  });

  it("appends new files and dependencies once", () => {
    const after = amended(built(), FORMS, {
      add_files: ["src/ir.h", "./src/ir.h", "src/label.c", "src/label.c"],
      add_depends_on: [TOKENS, TOKENS],
      rebuild: false,
    });
    const decision = nodeOf(after, FORMS).decision;
    expect(decision).toMatchObject({
      files: ["src/ir.h", "src/label.c"],
      depends_on: [TOKENS],
    });
    const again = amended(after, FORMS, {
      add_files: ["src/label.c"],
      add_depends_on: [TOKENS],
      rebuild: false,
    });
    expect(nodeOf(again, FORMS).decision).toEqual(decision);
  });

  it("gives a leaf that plans no files no files key", () => {
    const ledger = decided(unit([]));
    const after = amended(ledger, FORMS, { test_plan: full.test_plan });
    expect(nodeOf(after, FORMS).decision).not.toHaveProperty("files");
    const added = amended(ledger, FORMS, { add_files: ["src/ir.h"] });
    expect(nodeOf(added, FORMS).decision).toMatchObject({
      files: ["src/ir.h"],
    });
  });

  it("clears the build with rebuild: the leaf is ready and its dependent waits", () => {
    const ledger = built();
    const complete = inventionStatuses(ledger);
    expect(complete.get(FORMS)).toBe("complete");
    expect(complete.get(LOWERING)).toBe("complete");
    const after = amended(ledger, FORMS, { interface: full.interface });
    const node = nodeOf(after, FORMS);
    expect(node.build).toBeNull();
    expect(node.knowledge).toBe(nodeOf(ledger, FORMS).knowledge);
    expect(node.decision).toMatchObject({ interface: full.interface });
    expect(nodeOf(after, LOWERING)).toBe(nodeOf(ledger, LOWERING));
    const statuses = inventionStatuses(after);
    expect(statuses.get(FORMS)).toBe("ready_to_build");
    expect(statuses.get(LOWERING)).toBe("waiting");
  });

  it("keeps the files of the cleared build as planned files", () => {
    const after = amended(built(), FORMS, { add_files: ["src/label.c"] });
    expect(nodeOf(after, FORMS).decision).toMatchObject({
      files: ["src/ir.h", "src/ir.c", "src/label.c"],
    });
    const unplanned = amended(built(unit([])), FORMS, { approach: "a" });
    expect(nodeOf(unplanned, FORMS).decision).toMatchObject({
      files: ["src/ir.h", "src/ir.c"],
    });
  });

  it("is built again after a rebuild, and its dependent is then ready", () => {
    const after = amended(built(), FORMS, { interface: full.interface });
    const again = passing(["src/ir.h", "src/ir.c"], ["tests/test_ir.c"]);
    const statuses = inventionStatuses(run(after, [record(FORMS, again)]));
    expect(statuses.get(FORMS)).toBe("complete");
    expect(statuses.get(LOWERING)).toBe("ready_to_build");
  });

  it("keeps the build without rebuild; a new dependency then makes the leaf ready", () => {
    const ledger = built();
    const build = nodeOf(ledger, FORMS).build;
    const noted = amended(ledger, FORMS, {
      test_plan: full.test_plan,
      rebuild: false,
    });
    expect(nodeOf(noted, FORMS).build).toBe(build);
    expect(inventionStatuses(noted).get(FORMS)).toBe("complete");
    expect(inventionStatuses(noted).get(LOWERING)).toBe("complete");
    const after = amended(noted, FORMS, {
      add_depends_on: [TOKENS],
      rebuild: false,
    });
    expect(nodeOf(after, FORMS).build).toBe(build);
    expect(inventionStatuses(after).get(FORMS)).toBe("ready_to_build");
    expect(inventionStatuses(after).get(LOWERING)).toBe("waiting");
  });
});

describe("amendNode refusals", () => {
  const change = { interface: full.interface };

  it("refuses an existing leaf, a split and an undecided node", () => {
    expect(refusal(built(), ASSEMBLER, change)).toEqual({
      rule: "not_buildable",
      node_id: ASSEMBLER,
      message:
        "Node 1.2.2 is an existing leaf; only a buildable leaf that IA builds can be amended.",
    });
    const split = refusal(built(), "1.1", change);
    expect(split.rule).toBe("not_buildable");
    expect(split.message).toContain("Node 1.1 is a split;");
    const start = startInvention("Compiler", "Compile C to assembly.");
    expect(refusal(start, "1", change).message).toContain("is undecided;");
  });

  it("refuses an amend that gives only a reason", () => {
    const empty: Change[] = [{}, { rebuild: false }];
    for (const nothing of empty) {
      expect(refusal(built(), FORMS, nothing)).toEqual({
        rule: "not_buildable",
        node_id: FORMS,
        message:
          "An amend must change something: give at least one field besides reason.",
      });
    }
  });

  it("refuses a later node, the node itself and a missing node as a dependency", () => {
    for (const on of [LOWERING, FORMS, "1.2.1.1"]) {
      const error = refusal(built(), FORMS, { add_depends_on: [on] });
      expect(error.rule).toBe("invalid_dependency");
      expect(error.message).toContain(`Dependency ${on} `);
    }
  });
});

describe("amendGuard", () => {
  it("refuses a file that another node plans, and one that another node built", () => {
    const planned = guard(decided(), FORMS, { add_files: ["src/lower.c"] });
    expect(!planned.ok && planned.error.rule).toBe("file_owned_elsewhere");
    expect(!planned.ok && planned.error.message).toContain("node 1.2.1");
    const taken = { add_files: ["src/label.c", "src/lower_util.c"] };
    const recorded = guard(built(), FORMS, taken);
    expect(!recorded.ok && recorded.error.rule).toBe("file_owned_elsewhere");
    expect(!recorded.ok && recorded.error.node_id).toBe(FORMS);
    expect(guard(decided(), FORMS, taken).ok).toBe(true);
  });

  it("accepts a new path and the paths the leaf already has", () => {
    const own = ["src/label.c", "src/ir.h", "src/ir.c", "tests/test_ir.c"];
    expect(guard(built(), FORMS, { add_files: own }).ok).toBe(true);
  });

  it("refuses an interface that names another leaf's file without the dependency", () => {
    const naming = { interface: "ir_of() reads the kinds of src/tok.h." };
    const refused = guard(built(), FORMS, naming);
    expect(!refused.ok && refused.error.rule).toBe("undeclared_dependency");
    expect(!refused.ok && refused.error.message).toContain(
      "This leaf uses src/tok.h, which node 1.1.1 owns; add 1.1.1 to depends_on",
    );
    const declared = { ...naming, add_depends_on: [TOKENS] };
    expect(guard(built(), FORMS, declared).ok).toBe(true);
    expect(guard(built(), FORMS, { approach: "See src/ir.c." }).ok).toBe(true);
  });

  it("holds an amend only to the names it can change", () => {
    const old = unit(["src/ir.h"], [], { interface: "Kinds of src/tok.h." });
    const ledger = built(old);
    expect(guard(ledger, FORMS, { test_plan: full.test_plan }).ok).toBe(true);
    expect(guard(ledger, FORMS, { add_depends_on: [TOKENS] }).ok).toBe(true);
    const touched = guard(ledger, FORMS, { approach: full.approach });
    expect(!touched.ok && touched.error.rule).toBe("undeclared_dependency");
  });

  it("refuses a test command that cannot be spawned", () => {
    const refused = guard(built(), FORMS, { test_command: ["make test"] });
    expect(!refused.ok && refused.error.rule).toBe("not_buildable");
    expect(!refused.ok && refused.error.message).toContain("a whole command");
    const words = { test_command: ["make", "test"] };
    expect(guard(built(), FORMS, words).ok).toBe(true);
  });

  it("lets a node that is missing or cannot be amended pass, so the decision names it", () => {
    const taken = { add_files: ["src/lower.c"] };
    expect(guard(built(), "1.2.2.1", taken).ok).toBe(true);
    expect(guard(built(), ASSEMBLER, taken).ok).toBe(true);
    expect(refusal(built(), ASSEMBLER, taken).rule).toBe("not_buildable");
  });

  it("is not part of replay: amendNode applies what the guard refuses", () => {
    const taken = { add_files: ["src/lower.c"] };
    expect(guard(built(), FORMS, taken).ok).toBe(false);
    expect(amend(built(), FORMS, taken).ok).toBe(true);
  });
});
