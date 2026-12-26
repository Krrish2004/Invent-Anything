import { describe, expect, it } from "vitest";
import type { CompletenessAnswer } from "./inventionCompletenessAnswer.js";
import { completenessRecord } from "./inventionCompletenessRecord.js";

type Entry = CompletenessAnswer["requirements"][number];

const SENTENCES = ["A pool allocator.", "A ring buffer.", "No malloc."];
const ONE = ["A pool allocator."];
const NOT_JUDGED = "the critic did not judge it";
const UNPROVEN = "covered was claimed without an existing node and a test";
const LEAD =
  "The verdict IA accepted for each requirement sentence of the goal, with the nodes and the tests the critic named for it. A requirement counts as covered only when the critic named a node of the tree and a test, so check a covered one by reading the tests it names.";

const covered = (id: number, over: Partial<Entry> = {}): Entry => ({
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

/** The record that holds the given bullet lines. */
const recordOf = (...lines: string[]): string =>
  `# Completeness map\n\n${LEAD}\n\n${lines.join("\n")}\n`;

describe("completenessRecord", () => {
  it("records a covered, an uncovered and an unjudged requirement", () => {
    const answer = {
      requirements: [covered(1), gap(2, "No test fills\nthe ring.")],
    };
    const uncovered = [
      { id: 2, note: "No test fills the ring." },
      { id: 3, note: NOT_JUDGED },
    ];
    expect(completenessRecord(SENTENCES, answer, uncovered)).toBe(
      recordOf(
        "- R1, covered: A pool allocator.",
        "  - nodes: `1.1`",
        "  - tests: `tests/test_pool.c`",
        "- R2, not covered: A ring buffer.",
        "  - nodes: none",
        "  - tests: none",
        "  - note: No test fills the ring.",
        "- R3, not covered: No malloc.",
        "  - nodes: none",
        "  - tests: none",
        `  - note: ${NOT_JUDGED}`,
      ),
    );
  });

  it("takes the verdict from the uncovered list, not from the critic's claim", () => {
    const answer = {
      requirements: [covered(1, { nodes: ["1.9"] }), gap(2), covered(3)],
    };
    const uncovered = [{ id: 1, note: UNPROVEN }];
    expect(completenessRecord(SENTENCES, answer, uncovered)).toBe(
      recordOf(
        "- R1, not covered: A pool allocator.",
        "  - nodes: `1.9`",
        "  - tests: `tests/test_pool.c`",
        `  - note: ${UNPROVEN}`,
        "- R2, covered: A ring buffer.",
        "  - nodes: none",
        "  - tests: none",
        "- R3, covered: No malloc.",
        "  - nodes: `1.1`",
        "  - tests: `tests/test_pool.c`",
      ),
    );
  });

  it("keeps the critic's note of a covered requirement, on one line", () => {
    const noted = covered(1, { note: " Checked by\ntest_take_all.  " });
    const answer = { requirements: [noted] };
    expect(completenessRecord(ONE, answer, [])).toBe(
      recordOf(
        "- R1, covered: A pool allocator.",
        "  - nodes: `1.1`",
        "  - tests: `tests/test_pool.c`",
        "  - note: Checked by test_take_all.",
      ),
    );
  });

  it("has no note line without a note", () => {
    const answer = { requirements: [gap(1), gap(1, "  ")] };
    const text = completenessRecord(ONE, answer, [{ id: 1 }]);
    expect(text).toBe(
      recordOf(
        "- R1, not covered: A pool allocator.",
        "  - nodes: none",
        "  - tests: none",
      ),
    );
  });

  it("lists the names of every entry of an id once, each on one line", () => {
    const first = covered(1, {
      nodes: ["1.1", " 1.1 ", "1.2"],
      tests: ["make\ntest", "", "tests/test_pool.c"],
    });
    const second = covered(1, { nodes: ["1.2", "1.3"], note: "Second." });
    const answer = { requirements: [first, covered(2), second] };
    const text = completenessRecord(ONE, answer, []);
    expect(text).toBe(
      recordOf(
        "- R1, covered: A pool allocator.",
        "  - nodes: `1.1`, `1.2`, `1.3`",
        "  - tests: `make test`, `tests/test_pool.c`",
        "  - note: Second.",
      ),
    );
  });

  it("is one Markdown file: a title, the lead, the bullets and a last newline", () => {
    const text = completenessRecord(SENTENCES, { requirements: [] }, []);
    const lines = text.split("\n");
    expect(lines.slice(0, 4)).toEqual(["# Completeness map", "", LEAD, ""]);
    expect(lines.filter((line) => line.startsWith("- R"))).toHaveLength(3);
    expect(text.endsWith("  - tests: none\n")).toBe(true);
  });
});
