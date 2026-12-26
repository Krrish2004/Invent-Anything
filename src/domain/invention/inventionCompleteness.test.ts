import { describe, expect, it } from "vitest";
import {
  completenessBrief,
  completenessGuidance,
  completenessLimitations,
  completenessSchema,
  uncoveredRequirements,
  type Completeness,
} from "./inventionCompleteness.js";
import {
  completenessAnswerSchema,
  type CompletenessAnswer,
} from "./inventionCompletenessAnswer.js";
import { requirementSentences } from "./inventionCompletenessSentences.js";
import type {
  InventionBuild,
  InventionDecision,
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;
type Entry = CompletenessAnswer["requirements"][number];

const GOAL = "A C library with a pool allocator.\nNo malloc.";
const knowledge: InventionKnowledge = {
  what_it_is: "a C library",
  what_it_does: "hands out fixed-size blocks",
  sources: [{ basis: "observed", reference: "ISO C11" }],
};
const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 5 });
const built = (
  files: string[],
  tests: string[],
  test_command: string[],
): InventionBuild => ({
  build_id: 1,
  passed: true,
  attempts: 1,
  files: files.map(file),
  test_files: tests.map(file),
  loc: 5,
  test_command,
  exit_code: 0,
  duration_ms: 1,
  upstream_build_ids: [],
});
const node = (
  id: string,
  decision: InventionNode["decision"],
  build: InventionBuild | null = null,
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: id === "1" ? GOAL : `G${id}`,
  knowledge,
  decision,
  build,
});
const planned = (files: string[]): Buildable => ({
  kind: "buildable",
  interface: "pool_take(pool): void *",
  approach: "a free list",
  test_plan: "take every block once",
  estimated_loc: 5,
  depends_on: [],
  files,
});
const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "clib",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});

const POOL_TEST = ["make", "test", "TESTS=tests/test_pool.c"];
/** A root split with a recorded glue build over a built leaf and a `none` split of a planned leaf and a fact. */
const ledger = ledgerOf([
  node(
    "1",
    {
      kind: "split",
      glue: "link the parts",
      integration: "tests",
      test_command: ["make", "test"],
    },
    built([], [], ["make", "boot"]),
  ),
  node(
    "1.1",
    planned(["src/pool.c"]),
    built(["src/pool.c", "src/pool.h"], ["tests/test_pool.c"], POOL_TEST),
  ),
  node("1.2", {
    kind: "split",
    glue: "none needed",
    integration: "none",
    test_command: ["never", "shown"],
  }),
  node("1.2.1", planned(["src/ring.c"])),
  node("1.2.2", {
    kind: "atomic_fact",
    statement: "C11 has stdint.h",
    sources: knowledge.sources,
  }),
]);
const statuses = new Map<string, InventionNodeStatus>([
  ["1", "complete"],
  ["1.1", "complete"],
  ["1.2", "waiting"],
  ["1.2.1", "ready_to_build"],
]);
const SENTENCES = ["A C library with a pool allocator.", "No malloc."];

/** The tree line of one node in the brief of a ledger. */
const lineOf = (from: InventionLedger, id: string): string | undefined =>
  completenessBrief(from, statuses, SENTENCES)
    .split("\n")
    .find((line) => line.startsWith(`- \`${id}\` `));

/** The JSON example under the Answer shape heading. */
const exampleOf = (text: string): unknown => {
  const shape = text.slice(text.indexOf("## Answer shape"));
  const json = shape.slice(shape.indexOf("{"), shape.lastIndexOf("}") + 1);
  return JSON.parse(json);
};

describe("completenessBrief", () => {
  const text = completenessBrief(ledger, statuses, SENTENCES);

  it("names the invention, the read-only role and the goal", () => {
    expect(text.split("\n")[0]).toBe("# Completeness check of clib");
    expect(text).toContain(
      "You check whether a finished invention covers its goal. You may only read: use Read, Glob and Grep, and run nothing. Read a test before you call a requirement covered by it.",
    );
    expect(text).toContain(`## Goal\n\n${GOAL}\n\n## Requirements`);
  });

  it("numbers the requirements from R1", () => {
    expect(text).toContain(
      "## Requirements\n\nR1. A C library with a pool allocator.\nR2. No malloc.\n\n## Tree",
    );
  });

  it("lists every node in pre-order with its files, tests and JSON command", () => {
    const tree = [
      '- `1` T1 (split, complete): test command ["make","boot"]',
      '- `1.1` T1.1 (buildable, complete): files `src/pool.c`, `src/pool.h`; tests `tests/test_pool.c`; test command ["make","test","TESTS=tests/test_pool.c"]',
      "- `1.2` T1.2 (split, waiting)",
      "- `1.2.1` T1.2.1 (buildable, ready_to_build): files `src/ring.c`; tests none",
      "- `1.2.2` T1.2.2 (atomic_fact, unknown)",
    ];
    expect(text).toContain(
      `The ledger is \`.ia/invention.json\`.\n\n${tree.join("\n")}\n\n## What to do`,
    );
    expect(text).not.toContain("more node(s)");
  });

  it("takes the command and the files of the decision before a build", () => {
    const root = ledger.nodes["1"];
    const leaf = { ...planned(["src/ring.c"]), test_command: ["make", "x"] };
    if (root === undefined) throw new Error("the fixture has a root");
    const unbuilt = ledgerOf([{ ...root, build: null }, node("1.1", leaf)]);
    expect(lineOf(unbuilt, "1")).toBe(
      '- `1` T1 (split, complete): test command ["make","test"]',
    );
    expect(lineOf(unbuilt, "1.1")).toBe(
      '- `1.1` T1.1 (buildable, complete): files `src/ring.c`; tests none; test command ["make","x"]',
    );
  });

  it("shows the recorded command of a split that names no integration", () => {
    const glued = node(
      "1",
      { kind: "split", glue: "g" },
      built([], [], ["make", "boot"]),
    );
    expect(lineOf(ledgerOf([glued]), "1")).toBe(
      '- `1` T1 (split, complete): test command ["make","boot"]',
    );
  });

  it("marks existing software and an undecided node, and keeps a title on one line", () => {
    const existing: Buildable = {
      kind: "buildable",
      interface: "leftPad(text, width): string",
      approach: "use the package",
      test_plan: "none of its own",
      estimated_loc: 1,
      depends_on: [],
      existing: {
        source: {
          kind: "package",
          ecosystem: "npm",
          name: "left-pad",
          version: "1.3.0",
        },
      },
    };
    const pinned = built([], [], ["ia-pin", "package", "left-pad", "1.3.0"]);
    const open = { ...node("1.2", null), title: "Two\nlines  here" };
    const mixed = ledgerOf([
      node("1", { kind: "split", glue: "g" }),
      node("1.1", existing, pinned),
      open,
    ]);
    expect(lineOf(mixed, "1")).toBe("- `1` T1 (split, complete)");
    expect(lineOf(mixed, "1.1")).toBe(
      "- `1.1` T1.1 (buildable, complete): existing software, pinned and not built",
    );
    expect(lineOf(mixed, "1.2")).toBe(
      "- `1.2` Two lines here (undecided, waiting)",
    );
  });

  it("shows at most 20 paths of a list and cuts a line to 2000 characters", () => {
    const only = (build: InventionBuild): InventionLedger =>
      ledgerOf([node("1", planned(["a.c"]), build)]);
    const paths = Array.from({ length: 25 }, (_, at) => `src/f${at}.c`);
    const line = lineOf(only(built(paths, [], ["t"])), "1");
    expect(line).toContain(
      '`src/f19.c` and 5 more; tests none; test command ["t"]',
    );
    expect(line).not.toContain("src/f20.c");
    const words = Array.from({ length: 64 }, () => "w".repeat(100));
    const cut = lineOf(only(built([], [], words)), "1");
    expect(cut).toHaveLength(2000);
    expect(cut?.endsWith("…")).toBe(true);
  });

  it("says what to do and ends with the answer shape", () => {
    expect(text).toContain(
      "## What to do\n\nFor each requirement, name the nodes that implement it, by id, and the tests that exercise it: test files, or a test command of the tree.",
    );
    expect(text).toContain(
      "Mark a requirement covered only when a test you read would fail if the requirement were not met. Otherwise answer `covered: false` with a `note` that says what is missing.",
    );
    expect(text).toContain(
      "IA takes a requirement as covered only with at least one node id of the tree and one test.\n\n## Answer shape\n\n{",
    );
    expect(
      text.endsWith("Print only the JSON answer as your final output."),
    ).toBe(true);
  });
});

describe("completenessBrief on a large tree", () => {
  // A full binary tree of 801 nodes, level by level: nine full levels and 290 nodes of a tenth.
  const ids = ["1"];
  for (let at = 0; at < 400; at += 1) {
    const id = ids[at] ?? "";
    ids.push(`${id}.1`, `${id}.2`);
  }
  const title = "t".repeat(200);
  const wide = ledgerOf(ids.map((id) => ({ ...node(id, null), title })));
  const text = completenessBrief(wide, new Map(), SENTENCES);
  const shown = text.split("\n").filter((line) => line.startsWith("- `"));
  const shownIds = shown.map((line) => line.split("`")[1] ?? "");
  const depth = (id: string): number => id.split(".").length - 1;

  it("stops the tree at 60000 characters and counts the nodes left out", () => {
    const left = ids.length - shown.length;
    expect(shown[0]).toBe(`- \`1\` ${title} (undecided, unknown)`);
    expect(shown[1]).toBe(`- \`1.1\` ${title} (undecided, unknown)`);
    expect(left).toBeGreaterThan(0);
    const size = shown.join("\n").length;
    expect(size).toBeLessThanOrEqual(60_000);
    // One more line of about 240 characters would pass the limit.
    expect(size).toBeGreaterThan(60_000 - 300);
    expect(text).toContain(
      `(undecided, unknown)\n${left} more node(s) are not listed; read .ia/invention.json.\n\n## What to do`,
    );
    expect(text).toContain(
      "When the tree is too long to list here, its deepest nodes are left out and the last line counts them.",
    );
  });

  it("keeps the shallowest nodes, in pre-order, so every area is shown", () => {
    const deepest = Math.max(...shownIds.map((id) => depth(id)));
    const above = ids.filter((id) => depth(id) < deepest);
    expect(deepest).toBeGreaterThan(1);
    expect(shownIds).toEqual(expect.arrayContaining(above));
    expect(shownIds).toContain("1.2");
    expect(shownIds).toContain("1.2.2.2");
    // Pre-order: a node comes after its parent, and the left half of the tree before the right half.
    expect(shownIds.slice(0, 3)).toEqual(["1", "1.1", "1.1.1"]);
    const left = shownIds.indexOf("1.1.2");
    expect(left).toBeGreaterThan(2);
    expect(shownIds.indexOf("1.2")).toBeGreaterThan(left);
    // The nodes left out are of the deepest level shown, or below it.
    const out = ids.filter((id) => !shownIds.includes(id));
    expect(Math.min(...out.map((id) => depth(id)))).toBe(deepest);
  });
});

describe("the answer shape of the completeness brief", () => {
  const text = completenessBrief(ledger, statuses, SENTENCES);

  it("shows a covered and an uncovered entry the answer schema accepts", () => {
    const example = exampleOf(text);
    expect(example).toEqual({
      requirements: [
        {
          id: 1,
          covered: true,
          nodes: ["1.1"],
          tests: [expect.any(String)],
        },
        {
          id: 2,
          covered: false,
          nodes: [],
          tests: [],
          note: expect.any(String),
        },
      ],
    });
    expect(completenessAnswerSchema.safeParse(example).success).toBe(true);
  });

  it("states the limits the answer schema enforces", () => {
    expect(text).toContain(
      "Name at most 16 nodes and at most 16 tests in an entry, and keep a `note` within 400 characters.",
    );
    const takes = (named: number, note: number): boolean => {
      const names = Array.from({ length: named }, () => "1");
      const entry = {
        id: 1,
        covered: false,
        nodes: names,
        tests: names,
        note: "n".repeat(note),
      };
      const answer = { requirements: [entry] };
      return completenessAnswerSchema.safeParse(answer).success;
    };
    expect(takes(16, 400)).toBe(true);
    expect(takes(17, 1)).toBe(false);
    expect(takes(1, 401)).toBe(false);
  });

  it("takes an entry for each of the sentences a long goal gives", () => {
    const lines = Array.from(
      { length: 70 },
      (_, at) => `Requirement number ${at + 1} holds.`,
    );
    const sentences = requirementSentences(lines.join("\n"));
    const requirements = sentences.map((_, at) => ({
      id: at + 1,
      covered: false,
      nodes: [],
      tests: [],
    }));
    expect(requirements).toHaveLength(40);
    const parsed = completenessAnswerSchema.safeParse({ requirements });
    expect(parsed.success).toBe(true);
  });
});

describe("uncoveredRequirements", () => {
  const sentences = ["A pool allocator.", "A ring buffer.", "No malloc."];
  const NOT_JUDGED = "the critic did not judge it";
  const UNPROVEN = "covered was claimed without an existing node and a test";
  const entry = (id: number, over: Partial<Entry> = {}): Entry => ({
    id,
    covered: true,
    nodes: ["1.1"],
    tests: ["tests/test_pool.c"],
    ...over,
  });
  const gap = (id: number, note?: string): Entry => ({
    id,
    covered: false,
    nodes: [],
    tests: [],
    ...(note !== undefined && { note }),
  });
  const uncovered = (...requirements: Entry[]) =>
    uncoveredRequirements(sentences, { requirements }, ledger);

  it("lists nothing when every requirement has a node and a test", () => {
    expect(uncovered(entry(1), entry(3), entry(2))).toEqual([]);
    // A node id with white space around it still names its node.
    const spaced = entry(1, { nodes: [" 1.2.1 "] });
    expect(uncovered(spaced, entry(2), entry(3))).toEqual([]);
  });

  it("lists a requirement without an entry as not judged", () => {
    expect(uncovered(entry(1), entry(3), entry(9))).toStrictEqual([
      { id: 2, sentence: "A ring buffer.", note: NOT_JUDGED },
    ]);
    expect(uncovered().map((row) => row.id)).toEqual([1, 2, 3]);
  });

  it("does not take covered true with no node of the ledger", () => {
    const unknown = entry(2, { nodes: ["1.9", "toString", ""] });
    const none = entry(3, { nodes: [] });
    expect(uncovered(entry(1), unknown, none)).toStrictEqual([
      { id: 2, sentence: "A ring buffer.", note: UNPROVEN },
      { id: 3, sentence: "No malloc.", note: UNPROVEN },
    ]);
  });

  it("does not take covered true without a non-empty test", () => {
    const none = entry(1, { tests: [] });
    const blank = entry(2, { tests: ["", "  "] });
    expect(uncovered(none, blank, entry(3))).toStrictEqual([
      { id: 1, sentence: "A pool allocator.", note: UNPROVEN },
      { id: 2, sentence: "A ring buffer.", note: UNPROVEN },
    ]);
  });

  it("lists covered false with its note on one line, or with none", () => {
    const noted = gap(2, "No test fails\nwhen malloc  is called.");
    const named = entry(3, { covered: false, note: "  " });
    expect(uncovered(entry(1), noted, named)).toStrictEqual([
      {
        id: 2,
        sentence: "A ring buffer.",
        note: "No test fails when malloc is called.",
      },
      { id: 3, sentence: "No malloc." },
    ]);
  });

  it("takes any proving entry of an id, else the reason of the first", () => {
    expect(uncovered(entry(1), gap(2, "x"), entry(2), entry(3))).toEqual([]);
    const first = uncovered(
      entry(1),
      gap(2, "first"),
      entry(2, { tests: [] }),
      entry(3),
    );
    expect(first).toStrictEqual([
      { id: 2, sentence: "A ring buffer.", note: "first" },
    ]);
  });
});

describe("completenessSchema", () => {
  const refuses = (value: unknown): boolean =>
    !completenessSchema.safeParse(value).success;

  it("takes the counts alone and every optional field", () => {
    const bare = { requirements: 0, uncovered: [] };
    expect(completenessSchema.parse(bare)).toEqual(bare);
    const full = {
      requirements: 3,
      uncovered: [
        { id: 2, sentence: "No malloc.", note: "No test." },
        { id: 3, sentence: "Fast." },
      ],
      spend: { usd: 0.5, runs: 1, input_tokens: 10, output_tokens: 5 },
      suggested_next: "extend_invention_tree",
    };
    expect(completenessSchema.parse(full)).toEqual(full);
  });

  it("refuses an unknown key, a bad number and a missing list", () => {
    expect(refuses({ requirements: 1, uncovered: [], extra: 1 })).toBe(true);
    expect(refuses({ requirements: -1, uncovered: [] })).toBe(true);
    expect(refuses({ requirements: 1.5, uncovered: [] })).toBe(true);
    expect(refuses({ requirements: 1 })).toBe(true);
  });

  it("refuses a bad uncovered entry and another next step", () => {
    const refusesEntry = (entry: object): boolean =>
      refuses({ requirements: 1, uncovered: [entry] });
    expect(refusesEntry({ id: 0, sentence: "s" })).toBe(true);
    expect(refusesEntry({ id: 1 })).toBe(true);
    expect(refusesEntry({ id: 1, sentence: "s", why: "x" })).toBe(true);
    expect(refusesEntry({ id: 1, sentence: "s", note: null })).toBe(true);
    expect(refusesEntry({ id: 1, sentence: "s" })).toBe(false);
    const next = { requirements: 1, uncovered: [], suggested_next: "build" };
    expect(refuses(next)).toBe(true);
  });
});

describe("completenessLimitations and completenessGuidance", () => {
  const uncovered: Completeness["uncovered"] = [
    { id: 2, sentence: "No malloc.", note: "No test calls it." },
    { id: 3, sentence: "Fast." },
  ];
  const instruction =
    "write the missing files and tests, place them with extend_invention_tree, then build.";

  it("gives a line per requirement, with its note, then the count and what to do", () => {
    expect(completenessLimitations(uncovered)).toEqual([
      'Requirement 2 of the goal has no covering node or test: "No malloc." (No test calls it.)',
      'Requirement 3 of the goal has no covering node or test: "Fast."',
      `2 requirement(s) of the goal are not covered; ${instruction}`,
    ]);
  });

  it("gives no limitation when nothing is uncovered", () => {
    expect(completenessLimitations([])).toEqual([]);
  });

  it("names the ids and extend_invention_tree in one sentence of guidance", () => {
    expect(completenessGuidance(uncovered)).toBe(
      `Every node is built and verified, but 2 requirement(s) of the goal are not covered (ids 2, 3 in completeness.uncovered): ${instruction}`,
    );
    expect(completenessGuidance([])).toBe(
      "Every requirement of the goal is covered by a node and a test.",
    );
  });
});
