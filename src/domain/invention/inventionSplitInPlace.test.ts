import { describe, expect, it } from "vitest";
import {
  ASSEMBLER,
  FORMS,
  LOWERING,
  TOKENS,
  built,
  nodeOf,
  passing,
  record,
  run,
  unit,
} from "./inventionAmend.fixture.js";
import {
  INVENTION_MAX_DEPTH,
  INVENTION_MAX_NODES,
  inventionLedgerSchema,
} from "./inventionLedger.js";
import type { InventionLedger } from "./inventionLedger.js";
import { inventionLedgerProblems } from "./inventionModel.js";
import {
  splitInPlaceGuard,
  splitInPlaceSchema,
  splitLeafInPlace,
} from "./inventionSplitInPlace.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const FIRST = `${FORMS}.1`;
const SECOND = `${FORMS}.2`;
const GLUE = "The printer includes the kinds.";

const kinds = {
  title: "Form kinds",
  goal: "Declare every form and its operands.",
  interface: "enum ir_kind and struct ir_form",
  approach: "One enum and one tagged struct.",
  test_plan: "Every kind has a name.",
  estimated_loc: 90,
  files: ["src/ir.h"],
};
const printer = {
  title: "Form printer",
  goal: "Print a form as one line of text.",
  interface: "void ir_print(const struct ir_form *form)",
  approach: "A switch over the kind.",
  test_plan: "Every kind prints one line.",
  estimated_loc: 110,
  files: ["src/ir.c", "tests/test_ir.c"],
};
type Part = typeof kinds & { test_command?: string[]; uses_first?: boolean };

/** The raw decision, as a decide request carries it. */
const raw = (first: Part = kinds, second: Part = printer) => ({
  kind: "split_in_place",
  reason: "The forms outgrew one leaf.",
  glue: GLUE,
  children: [first, second],
});
/** The Forms leaf depends on Tokens here, so that the children have a dependency to keep. */
const tree = (): InventionLedger => built(unit(["src/ir.h"], [TOKENS]));
const split = (
  ledger: InventionLedger,
  id: string,
  first?: Part,
  second?: Part,
) =>
  splitLeafInPlace(
    ledger,
    nodeOf(ledger, id),
    splitInPlaceSchema.parse(raw(first, second)),
  );
const accepted = (first?: Part, second?: Part): InventionLedger => {
  const ledger = tree();
  const result = split(ledger, FORMS, first, second);
  if (!result.ok) throw new Error(result.error.message);
  expect(inventionLedgerProblems(result.value)).toEqual([]);
  expect(inventionLedgerSchema.safeParse(result.value).success).toBe(true);
  expect(result.value.revision).toBe(ledger.revision + 1);
  return result.value;
};
const refusal = (first?: Part, second?: Part, id = FORMS) => {
  const ledger = tree();
  const before = structuredClone(ledger);
  const result = split(ledger, id, first, second);
  expect(ledger).toEqual(before);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
};
const guard = (first?: Part, second?: Part, id = FORMS) =>
  splitInPlaceGuard(id, splitInPlaceSchema.parse(raw(first, second)))(tree());

describe("splitInPlaceSchema", () => {
  const parses = (value: unknown) =>
    splitInPlaceSchema.safeParse(value).success;

  it("parses a full example and fills uses_first", () => {
    const command = ["make", "test"];
    const second = { ...printer, test_command: command, uses_first: true };
    expect(splitInPlaceSchema.parse(raw(kinds, second))).toEqual({
      ...raw(),
      children: [{ ...kinds, uses_first: false }, second],
    });
  });

  it("refuses an unknown key, a wrong number of children and a child without files", () => {
    expect(parses(raw())).toBe(true);
    expect(parses({ ...raw(), depends_on: [TOKENS] })).toBe(false);
    expect(parses({ ...raw(), reason: " " })).toBe(false);
    expect(parses({ ...raw(), children: [kinds] })).toBe(false);
    const three = [kinds, printer, kinds];
    expect(parses({ ...raw(), children: three })).toBe(false);
    const child = (extra: object) =>
      parses(raw(kinds, { ...printer, ...extra }));
    expect(child({ prior_art: "none" })).toBe(false);
    expect(child({ files: [] })).toBe(false);
    expect(child({ estimated_loc: 121 })).toBe(false);
    expect(child({ test_command: [] })).toBe(false);
    expect(child({ title: " " })).toBe(false);
  });
});

describe("splitLeafInPlace", () => {
  it("makes the leaf a split whose two new children take its files", () => {
    const leaf = nodeOf(tree(), FORMS);
    const after = accepted();
    expect(nodeOf(after, FORMS)).toEqual({
      ...leaf,
      decision: { kind: "split", glue: GLUE, integration: "none" },
      build: null,
    });
    const { title, goal, files, ...text } = kinds;
    expect(nodeOf(after, FIRST)).toEqual({
      node_id: FIRST,
      title,
      goal,
      knowledge: leaf.knowledge,
      decision: { kind: "buildable", ...text, depends_on: [TOKENS], files },
      build: null,
    });
    const second = nodeOf(after, SECOND);
    expect(second.title).toBe(printer.title);
    expect(second.decision).toMatchObject({
      depends_on: [TOKENS],
      files: printer.files,
    });
    expect(second.decision).not.toHaveProperty("test_command");
  });

  it("leaves every dependent as it is", () => {
    const after = accepted();
    expect(nodeOf(after, LOWERING)).toEqual(nodeOf(tree(), LOWERING));
    expect(nodeOf(after, LOWERING).decision).toMatchObject({
      depends_on: [FORMS],
    });
  });

  it("leaves the children ready to build, and the split and its dependent waiting", () => {
    const statuses = inventionStatuses(accepted());
    expect(statuses.get(FIRST)).toBe("ready_to_build");
    expect(statuses.get(SECOND)).toBe("ready_to_build");
    expect(statuses.get(FORMS)).toBe("waiting");
    expect(statuses.get(LOWERING)).toBe("waiting");
  });

  it("makes the second child depend on the first with uses_first, and keeps its command", () => {
    const command = ["make", "test"];
    const second = { ...printer, test_command: command, uses_first: true };
    const after = accepted({ ...kinds, uses_first: true }, second);
    expect(nodeOf(after, FIRST).decision).toMatchObject({
      depends_on: [TOKENS],
    });
    expect(nodeOf(after, SECOND).decision).toMatchObject({
      depends_on: [TOKENS, FIRST],
      test_command: command,
    });
    const statuses = inventionStatuses(after);
    expect(statuses.get(FIRST)).toBe("ready_to_build");
    expect(statuses.get(SECOND)).toBe("waiting");
  });

  it("lets a child name new paths, and stores each path once", () => {
    const more = ["src/ir.c", "./src/ir.c", "tests/test_ir.c", "src/text.c"];
    const after = accepted(kinds, { ...printer, files: more });
    expect(nodeOf(after, SECOND).decision).toMatchObject({
      files: ["src/ir.c", "tests/test_ir.c", "src/text.c"],
    });
  });

  it("is complete again once both children are built, and its dependent is then ready", () => {
    const rebuilt = run(accepted(), [
      record(FIRST, passing(["src/ir.h"], [])),
      record(SECOND, passing(["src/ir.c"], ["tests/test_ir.c"])),
    ]);
    const statuses = inventionStatuses(rebuilt);
    expect(statuses.get(FORMS)).toBe("complete");
    expect(statuses.get(LOWERING)).toBe("ready_to_build");
  });
});

describe("splitLeafInPlace refusals", () => {
  it("refuses an existing leaf, a split and an undecided node", () => {
    expect(refusal(kinds, printer, ASSEMBLER)).toEqual({
      rule: "not_buildable",
      node_id: ASSEMBLER,
      message:
        "Node 1.2.2 is an existing leaf; only a buildable leaf that IA builds can be split in place.",
    });
    expect(refusal(kinds, printer, "1.1").message).toContain("is a split;");
    const start = startInvention("Compiler", "Compile C to assembly.");
    const open = split(start, "1");
    expect(!open.ok && open.error.rule).toBe("not_buildable");
    expect(!open.ok && open.error.message).toContain("is undecided;");
  });

  it("refuses two children with one title, and a child with the leaf's title", () => {
    const same = refusal(kinds, { ...printer, title: "  form   KINDS " });
    expect(same.rule).toBe("trivial_split");
    expect(refusal({ ...kinds, title: "forms" }).rule).toBe("trivial_split");
    const named = refusal(kinds, { ...printer, title: "Forms" });
    expect(named.rule).toBe("trivial_split");
    expect(named.node_id).toBe(FORMS);
  });

  it("refuses a leaf at the maximum depth and accepts one level above it", () => {
    const at = (depth: number) => {
      const id = ["1", ...Array.from({ length: depth }, () => "1")].join(".");
      const leaf = { ...nodeOf(tree(), FORMS), node_id: id };
      const ledger = { ...tree(), nodes: { [id]: leaf } };
      return splitLeafInPlace(ledger, leaf, splitInPlaceSchema.parse(raw()));
    };
    const deepest = at(INVENTION_MAX_DEPTH);
    expect(!deepest.ok && deepest.error.rule).toBe("depth_limit");
    expect(at(INVENTION_MAX_DEPTH - 1).ok).toBe(true);
  });

  it("refuses when two more nodes would pass the node limit", () => {
    const leaf = nodeOf(tree(), FORMS);
    const holding = (count: number) => {
      const others = Array.from({ length: count - 1 }, (_, i) => `n${i}`);
      const ids = [FORMS, ...others];
      const nodes = Object.fromEntries(ids.map((id) => [id, leaf]));
      const ledger = { ...tree(), nodes };
      return splitLeafInPlace(ledger, leaf, splitInPlaceSchema.parse(raw()));
    };
    const full = holding(INVENTION_MAX_NODES - 1);
    expect(!full.ok && full.error.rule).toBe("node_limit");
    expect(holding(INVENTION_MAX_NODES - 2).ok).toBe(true);
  });

  it("refuses a path given to both children, before it looks for a lost one", () => {
    const first = { ...kinds, files: ["src/ir.h", "./src/ir.c"] };
    const both = refusal(first, { ...printer, files: ["src/ir.c"] });
    expect(both).toEqual({
      rule: "file_owned_elsewhere",
      node_id: FORMS,
      message: "Path ./src/ir.c is given to both children.",
    });
  });

  it("refuses a planned, a built and a test path that goes to neither child", () => {
    expect(refusal(kinds, { ...printer, files: ["src/ir.c"] })).toEqual({
      rule: "files_required",
      node_id: FORMS,
      message: "Path tests/test_ir.c of node 1.1.2 goes to neither child.",
    });
    const planned = refusal({ ...kinds, files: ["src/kinds.h"] }, printer);
    expect(planned.message).toBe(
      "Path src/ir.h of node 1.1.2 goes to neither child.",
    );
    const source = refusal(kinds, { ...printer, files: ["tests/test_ir.c"] });
    expect(source.message).toBe(
      "Path src/ir.c of node 1.1.2 goes to neither child.",
    );
  });
});

describe("splitInPlaceGuard", () => {
  it("refuses a new path that another node owns", () => {
    const taken = [...printer.files, "src/tok.h"];
    const result = guard(kinds, { ...printer, files: taken });
    expect(!result.ok && result.error).toEqual({
      rule: "file_owned_elsewhere",
      node_id: FORMS,
      message:
        "Path src/tok.h belongs to node 1.1.1; give this leaf only paths that no other node plans or built.",
    });
  });

  it("accepts the leaf's own paths and a new path nobody owns", () => {
    expect(guard().ok).toBe(true);
    const more = [...printer.files, "src/text.c"];
    expect(guard(kinds, { ...printer, files: more }).ok).toBe(true);
  });

  it("refuses a child whose test command cannot be spawned", () => {
    const result = guard(kinds, { ...printer, test_command: ["make test"] });
    expect(!result.ok && result.error.rule).toBe("not_buildable");
    expect(!result.ok && result.error.message).toContain("a whole command");
    const words = { ...kinds, test_command: ["make", "test"] };
    expect(guard(words).ok).toBe(true);
  });

  it("lets a node that is missing or cannot be split in place pass, so the decision names it", () => {
    const taken = { ...printer, files: [...printer.files, "src/tok.h"] };
    expect(guard(kinds, taken, "1.2.2.1").ok).toBe(true);
    expect(guard(kinds, taken, ASSEMBLER).ok).toBe(true);
    expect(refusal(kinds, taken, ASSEMBLER).rule).toBe("not_buildable");
  });

  it("is not part of replay: splitLeafInPlace applies what the guard refuses", () => {
    const taken = { ...printer, files: [...printer.files, "src/tok.h"] };
    expect(guard(kinds, taken).ok).toBe(false);
    expect(split(tree(), FORMS, kinds, taken).ok).toBe(true);
  });
});
