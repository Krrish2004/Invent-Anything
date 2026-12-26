import { describe, expect, it } from "vitest";
import {
  RED_RULE,
  brief,
  failed,
  lexer,
  node,
  queue,
  targetOf,
} from "./inventionRepairBrief.fixture.js";
import { repairBrief } from "./inventionRepairBrief.js";

// The rules of the task and repairAttemptNote are tested in inventionRepairBriefRules.test.ts.

/** The brief of a failure of `make test` that printed the output. */
const failureBrief = (output: string): string =>
  brief({ failure: failed(output) });

const FENCE = "```";
const OMITTED =
  "upstream and not listed. If the fault is in none of the listed leaves, change nothing and name the file you suspect in your final message.";

describe("repairBrief", () => {
  it("renders the exact brief for a small case", () => {
    expect(brief()).toBe(
      [
        "# Repair node 1: Kernel",
        "",
        "## What fails",
        "",
        "This command fails:",
        "",
        "`make boot TEST=all`",
        "",
        "The end of its output:",
        "",
        FENCE,
        "boot_all: FAIL",
        "src/queue.c:12: bad length",
        FENCE,
        "",
        "## The node",
        "",
        "Boot and print ready.",
        "",
        "Glue: kmain starts the queue, then the lexer.",
        "",
        "## Leaves you may change",
        "",
        "- Node 1.1 Queue. Source: `src/queue.c`, `src/queue.h`. Tests: `tests/test_queue.c`. Run: `make test`. Why: the output names src/queue.c; joined directly by node 1",
        "",
        "## Rules for this task",
        "",
        "- Find the leaf at fault and fix its source, so that the command passes.",
        "- Edit only the listed leaves' source and test files. IA leaves unattributed new files in place and stops this repair.",
        RED_RULE,
        "- You may add test cases. Never change or remove an existing test case, expected output or corpus file: IA runs the old tests as they were against your change. If the contract of a leaf itself must change, change nothing and say so in your final message: that needs an amended decision, not a repair.",
        "- Do not change the test files of the failing node: `tests/boot_all.c`. IA restores them.",
        "- Run the tests of each leaf you change, then the failing command, if you can.",
        "- This task changes existing files: write no new implementation file.",
        "- Do not call any IA tool.",
      ].join("\n"),
    );
  });

  it("puts the sections in order and ends without a newline", () => {
    const text = brief({ omitted: 2, nested: ["mm"] });
    const marks = [
      "# Repair node 1: Kernel",
      "\n\n## What fails\n\n",
      "\n\n## The node\n\n",
      "\n\n## Leaves you may change\n\n- Node 1.1 Queue.",
      `\n\n2 more leaves are ${OMITTED}`,
      "\n\nNested inventions upstream",
      "\n\n## Rules for this task\n\n- Find the leaf",
    ];
    const places = marks.map((mark) => text.indexOf(mark));
    expect(places[0]).toBe(0);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
    expect(new Set(places).size).toBe(marks.length);
    expect(text.endsWith("- Do not call any IA tool.")).toBe(true);
  });

  it("cuts the output to its last 4000 characters", () => {
    const text = failureBrief(`HEAD${"x".repeat(5000)}TAIL`);
    const kept = `${"x".repeat(3996)}TAIL`;
    expect(text).toContain(`${FENCE}\n${kept}\n${FENCE}`);
    expect(text).not.toContain("HEAD");
    expect(text).toContain("This command fails:\n\n`make test`\n\n");
  });

  it("says so when the command printed nothing", () => {
    const text = failureBrief(" \n\n");
    const said = "`make test`\n\nIt printed no output.\n\n## The node";
    expect(text).toContain(said);
    expect(text).not.toContain(FENCE);
    expect(text).not.toContain("The end of its output:");
  });

  it("fences output that holds a fence with a longer one", () => {
    const longer = `\`${FENCE}`;
    const block = `\n\n${longer}\na\n${FENCE}\nb\n${longer}\n\n`;
    expect(failureBrief(`a\n${FENCE}\nb`)).toContain(block);
  });

  it("quotes a command word a shell would split", () => {
    const command = ["sh", "-c", "make boot TEST=a && make boot TEST=b"];
    const text = brief({ failure: { command, output: "FAIL" } });
    expect(text).toContain("`sh -c 'make boot TEST=a && make boot TEST=b'`");
  });

  it("quotes a command word that holds a single quote", () => {
    const command = ["sh", "-c", "echo it's"];
    const text = brief({ failure: { command, output: "FAIL" } });
    expect(text).toContain("`sh -c 'echo it'\\''s'`");
  });

  it("gives the interface of a leaf and only the goal of an undecided node", () => {
    const decision = {
      kind: "buildable" as const,
      interface: "queue_push(q, item) returns 0 or -1.",
      approach: "a",
      test_plan: "t",
      estimated_loc: 10,
      depends_on: [],
    };
    const leaf = repairBrief(targetOf(), { ...node, decision });
    const open = repairBrief(targetOf(), { ...node, decision: null });
    expect(leaf).toContain(
      "## The node\n\nBoot and print ready.\n\nInterface: queue_push(q, item) returns 0 or -1.\n\n## Leaves",
    );
    expect(open).toContain(
      "## The node\n\nBoot and print ready.\n\n## Leaves you may change",
    );
  });
});

describe("repairBrief leaves", () => {
  it("lists a suspect without tests, command or reasons", () => {
    const text = brief({ suspects: [queue, lexer] });
    expect(text).toContain(
      "by node 1\n- Node 1.2.1 Lexer. Source: `src/lexer.c`. Tests: none. Why: not ranked\n\n## Rules",
    );
  });

  it("says that no leaf is listed", () => {
    expect(brief({ suspects: [] })).toContain(
      "## Leaves you may change\n\nNone is listed.\n\n## Rules for this task",
    );
  });

  it("counts the leaves that are not listed", () => {
    const one = `\n\n1 more leaf is ${OMITTED}`;
    expect(brief({ omitted: 3 })).toContain(
      `by node 1\n\n3 more leaves are ${OMITTED}\n\n## Rules`,
    );
    expect(brief({ omitted: 1 })).toContain(one);
    expect(brief()).not.toContain("upstream and not listed");
  });

  it("names the folders of nested inventions", () => {
    expect(brief({ nested: ["mm", "drivers/gpu"] })).toContain(
      "by node 1\n\nNested inventions upstream are not yours to change; their repair runs in their own folder: `mm`, `drivers/gpu`.\n\n## Rules",
    );
    expect(brief()).not.toContain("Nested inventions");
  });

  it("lists at most 50 paths of a suspect and counts the rest", () => {
    const tests = Array.from({ length: 53 }, (_, i) => `tests/t${i}.c`);
    const text = brief({ suspects: [{ ...queue, test_files: tests }] });
    expect(text).toContain("`tests/t49.c` and 3 more. Run: `make test`.");
    expect(text).not.toContain("tests/t50.c");
  });
});
