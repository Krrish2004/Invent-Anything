import { describe, expect, it } from "vitest";
import type {
  InventionBuild,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { OWNERSHIP_ROWS, ownershipSection } from "./inventionOwnershipTable.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "observed" as const, reference: "r" }],
};
const recorded = (path: string) => ({ path, sha256: "a".repeat(64), loc: 5 });
const build = (paths: string[], tests: string[] = []): InventionBuild => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: paths.map(recorded),
  test_files: tests.map(recorded),
  loc: 5,
  test_command: ["t"],
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
interface LeafOptions {
  readonly title?: string;
  readonly face?: string;
  readonly files?: string[];
  readonly build?: InventionBuild;
}
const leaf = (id: string, options: LeafOptions = {}): InventionNode => ({
  node_id: id,
  title: options.title ?? `Leaf ${id}`,
  goal: `Goal ${id}.`,
  knowledge,
  decision: {
    kind: "buildable",
    interface: options.face ?? "api()",
    approach: "a",
    test_plan: "t",
    estimated_loc: 10,
    depends_on: [],
    ...(options.files !== undefined && { files: options.files }),
  },
  build: options.build ?? null,
});
const split = (id: string): InventionNode => ({
  node_id: id,
  title: `Split ${id}`,
  goal: `Goal ${id}.`,
  knowledge,
  decision: { kind: "split", glue: "g" },
  build: null,
});
const open = (
  id: string,
  title = "Open",
  goal = "Decide it.",
): InventionNode => ({
  node_id: id,
  title,
  goal,
  knowledge: null,
  decision: null,
  build: null,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "test",
  revision: 9,
  nodes: Object.fromEntries(nodes.map((node) => [node.node_id, node])),
});
const rows = (text: string): string[] =>
  text.split("\n").filter((line) => line.startsWith("- "));
const idsOf = (text: string): (string | undefined)[] =>
  rows(text).map((row) => row.split(" ")[1]);
/** The row of a leaf at 1.1, as the brief of 1.2 shows it. */
const rowOf = (node: InventionNode): string | undefined =>
  rows(ownershipSection(ledgerOf([split("1"), node, open("1.2")]), "1.2"))[0];

/** Ids `depth` levels below `id`, left to right. */
const below = (id: string, depth: number): string[] =>
  depth === 0
    ? [id]
    : [`${id}.1`, `${id}.2`].flatMap((child) => below(child, depth - 1));
/** The 32 deepest ids of a full tree of depth 5, in post-order. */
const DEEP = below("1", 5);
const INNER = [0, 1, 2, 3, 4].flatMap((depth) => below("1", depth));
const PLANNED = "1.2.2.2.2.2";
type Make = (id: string, index: number) => InventionNode;
/** A full tree whose 32 deepest nodes come from `make`; the last one is the node being planned. */
const wide = (make: Make): InventionLedger =>
  ledgerOf([...INNER.map(split), ...DEEP.map(make)]);
/** A wide tree whose deep nodes before `first` are undecided: 31 - first leaves come before the planned node. */
const leavesFrom = (first: number): InventionLedger =>
  wide((id, index) => (index < first || index === 31 ? open(id) : leaf(id)));

describe("ownershipSection", () => {
  it("is empty for the root, an unknown node and a node with no earlier leaf", () => {
    expect(ownershipSection(ledgerOf([open("1")]), "1")).toBe("");
    const ledger = ledgerOf([split("1"), leaf("1.1"), leaf("1.2")]);
    expect(ownershipSection(ledger, "1")).toBe("");
    expect(ownershipSection(ledger, "1.1")).toBe("");
    expect(ownershipSection(ledger, "1.2.1")).toBe("");
    expect(ownershipSection(ledger, "1.2")).not.toBe("");
    const undecided = ledgerOf([split("1"), open("1.1"), open("1.2")]);
    expect(ownershipSection(undecided, "1.2")).toBe("");
  });

  it("lists the earlier leaves in post-order and never a later leaf", () => {
    // Stored out of order: the rows follow the tree, not the insertion order.
    const ledger = ledgerOf([
      leaf("1.2.2", { title: "Printer", files: ["src/print.mjs"] }),
      leaf("1.1.2", {
        title: "Parser",
        face: "parse(tokens): Ast",
        files: ["src/parser.mjs", "src/ast.mjs"],
      }),
      open("1.2.1"),
      leaf("1.1.1", {
        title: "Lexer",
        face: "tokenize(source): Token[]",
        build: build(["src/lexer.mjs"]),
      }),
      split("1.2"),
      split("1.1"),
      split("1"),
    ]);
    const table = [
      "- 1.1.1 Lexer: src/lexer.mjs | tokenize(source): Token[]",
      "- 1.1.2 Parser: src/parser.mjs, src/ast.mjs | parse(tokens): Ast",
    ].join("\n");
    const expected = [
      "## Earlier leaves this node may use",
      "Use a file of a listed leaf only with that leaf's id in depends_on, and never plan a file that a listed leaf owns.",
      table,
      "When you split, write in each child's goal the files and signatures its sibling may rely on, because later planners see only what decisions say.",
    ].join("\n\n");
    expect(ownershipSection(ledger, "1.2.1")).toBe(expected);
  });

  it("names the build's files, not its tests, in place of the planned files", () => {
    const files = ["src/plan.ts", "src/plan.test.ts"];
    const planned = "- 1.1 Leaf 1.1: src/plan.ts, src/plan.test.ts | api()";
    expect(rowOf(leaf("1.1", { files }))).toBe(planned);
    const built = build(["src/real.ts"], ["src/real.test.ts"]);
    expect(rowOf(leaf("1.1", { files, build: built }))).toBe(
      "- 1.1 Leaf 1.1: src/real.ts | api()",
    );
    // A build that recorded no file leaves the plan as the best answer.
    expect(rowOf(leaf("1.1", { files, build: build([]) }))).toBe(planned);
    expect(rowOf(leaf("1.1"))).toContain(": no files planned | ");
  });

  it("names at most 6 paths and counts the rest", () => {
    const paths = (count: number): string[] =>
      Array.from({ length: count }, (_, index) => `src/f${index}.c`);
    const six = paths(6).join(", ");
    expect(rowOf(leaf("1.1", { files: paths(6) }))).toBe(
      `- 1.1 Leaf 1.1: ${six} | api()`,
    );
    expect(rowOf(leaf("1.1", { build: build(paths(9)) }))).toBe(
      `- 1.1 Leaf 1.1: ${six}, +3 more | api()`,
    );
  });

  it("names only whole paths when six would pass 400 characters", () => {
    // Nine distinct paths of `length` characters each.
    const nine = (length: number): string[] =>
      [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => `src/${n}`.padEnd(length, "d"));
    const row = (files: string[]): string | undefined =>
      rowOf(leaf("1.1", { files }));
    // Six paths of 70 characters and the count take 439 characters; five
    // and the count take 367.
    const five = nine(70).slice(0, 5).join(", ");
    expect(row(nine(70))).toBe(`- 1.1 Leaf 1.1: ${five}, +4 more | api()`);
    expect(row(nine(70))).not.toContain("...");
    // Six paths of 65 characters take exactly 400: all six are named.
    const six = nine(65).slice(0, 6);
    expect(row(six)).toBe(`- 1.1 Leaf 1.1: ${six.join(", ")} | api()`);
    // With a count they take 409, so one path fewer is named.
    const fewer = nine(65).slice(0, 5).join(", ");
    expect(row(nine(65))).toBe(`- 1.1 Leaf 1.1: ${fewer}, +4 more | api()`);
  });

  it("labels an existing leaf by its kind and a nested leaf by its folder", () => {
    // The nested kind joins the source union with a later request, so the
    // node is built as a plain object and cast.
    const existing = (source: object): string | undefined => {
      const node = leaf("1.1", { title: "Part" });
      const decision = { ...node.decision, existing: { source } };
      return rowOf({ ...node, decision } as unknown as InventionNode);
    };
    const gcc = {
      kind: "tool",
      name: "gcc",
      version_command: ["gcc", "--version"],
      version: "13.2.0",
    };
    expect(existing(gcc)).toBe("- 1.1 Part: existing tool | api()");
    expect(existing({ kind: "invention", path: "mm", runner: "c" })).toBe(
      "- 1.1 Part: nested invention in mm/ | api()",
    );
    expect(existing({ kind: "invention", path: "drivers/gpu/" })).toBe(
      "- 1.1 Part: nested invention in drivers/gpu/ | api()",
    );
  });

  it("cuts the interface to its first line and to 160 characters", () => {
    const face = (text: string): string | undefined =>
      rowOf(leaf("1.1", { face: text }))?.split(" | ")[1];
    expect(face("\n  alloc(size): void *\t\nfree(block): void")).toBe(
      "alloc(size): void *",
    );
    expect(face("y".repeat(160))).toBe("y".repeat(160));
    expect(face("x".repeat(200))).toBe(`${"x".repeat(157)}...`);
  });

  it("keeps a row on one line and cuts a long list of paths", () => {
    const node = leaf("1.1", {
      title: "Page\n  frames",
      files: ["p".repeat(500), "src/b.c"],
    });
    const cut = `${"p".repeat(397)}...`;
    expect(rowOf(node)).toBe(`- 1.1 Page frames: ${cut} | api()`);
  });
});

describe("ownershipSection with more leaves than rows", () => {
  it("lists the 24 nearest of 30 leaves and counts the rest", () => {
    // The first deep node is undecided: 30 leaves come before the planned one.
    const text = ownershipSection(leavesFrom(1), PLANNED);
    expect(rows(text)).toHaveLength(OWNERSHIP_ROWS);
    expect(idsOf(text)).toEqual(DEEP.slice(7, 31));
    expect(text).toContain("\n\n6 more earlier leaves are not listed.\n\n");
  });

  it("counts no unlisted leaf when all fit, and a single one in the singular", () => {
    const all = ownershipSection(leavesFrom(7), PLANNED);
    expect(idsOf(all)).toEqual(DEEP.slice(7, 31));
    expect(all).not.toContain("not listed");
    const one = ownershipSection(leavesFrom(6), PLANNED);
    expect(idsOf(one)).toEqual(DEEP.slice(7, 31));
    expect(one).toContain("\n\n1 more earlier leaf is not listed.\n\n");
  });

  it("keeps a far leaf that shares words over a nearer leaf that shares none", () => {
    const goal = "Pick the next thread from the run queue.";
    const sharing: Record<number, LeafOptions> = {
      1: { title: "Thread queue" },
      2: { face: "runQueuePush(item)" },
      3: { files: ["src/next_pick.c"] },
      // Only noise words are shared: this leaf counts as sharing none.
      4: { face: "from the src tests" },
    };
    const make = (id: string, index: number): InventionNode =>
      index === 31
        ? open(id, "Scheduler", goal)
        : leaf(id, sharing[index] ?? {});
    const text = ownershipSection(wide(make), PLANNED);
    expect(idsOf(text)).toEqual([...DEEP.slice(1, 4), ...DEEP.slice(10, 31)]);
    expect(text).toContain("\n\n7 more earlier leaves are not listed.\n\n");
  });

  it("gives the same text however the ledger stores its nodes", () => {
    const make = (id: string, index: number): InventionNode =>
      index === 31
        ? open(id, "Queue", "Hold threads.")
        : leaf(id, { title: index % 2 === 0 ? "Thread queue" : "Other" });
    const nodes = [...INNER.map(split), ...DEEP.map(make)];
    const text = ownershipSection(ledgerOf(nodes), PLANNED);
    expect(ownershipSection(ledgerOf(nodes), PLANNED)).toBe(text);
    const reversed = ledgerOf([...nodes].reverse());
    expect(ownershipSection(reversed, PLANNED)).toBe(text);
    // Equal counts of shared words go to the later leaves: every even leaf
    // shares "queue", then the last 8 odd ones fill the table.
    const kept = (index: number): boolean => index % 2 === 0 || index >= 15;
    const expected = DEEP.slice(0, 31).filter((_, index) => kept(index));
    expect(idsOf(text)).toEqual(expected);
  });

  it("stays under 20,000 characters with the longest titles, paths and interfaces", () => {
    const fields = {
      title: "T".repeat(200),
      face: "i".repeat(4000),
      files: ["p".repeat(1024), "q".repeat(1024)],
    };
    const make = (id: string, index: number): InventionNode =>
      index === 31 ? open(id) : leaf(id, fields);
    const text = ownershipSection(wide(make), PLANNED);
    expect(rows(text)).toHaveLength(OWNERSHIP_ROWS);
    // "- " id " " title ": " paths " | " interface
    const longest = 2 + PLANNED.length + 1 + 200 + 2 + 400 + 3 + 160;
    for (const row of rows(text)) expect(row).toHaveLength(longest);
    expect(text.length).toBeLessThan(20_000);
  });
});
