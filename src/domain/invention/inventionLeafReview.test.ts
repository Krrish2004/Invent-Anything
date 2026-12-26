import { describe, expect, it } from "vitest";
import {
  addReviewRound,
  leafCost,
  leafReviewSchema,
  leafSpends,
  reviewerKind,
  reviewNotes,
  reviewRecord,
  withCriticSpend,
  withReviewNote,
  type LeafReview,
  type ReviewedEntry,
} from "./inventionLeafReview.js";
import type { LensFinding } from "./inventionReview.js";
import { NO_SPEND, type InventionSpend } from "./inventionSpend.js";

const LEAD =
  "The review panel read this leaf after its tests passed and before its build was recorded. The findings are those of the last round, on the recorded build.";
const LEAD_BLOCKER =
  "The review panel read this leaf after its tests passed and before its build was recorded. The findings are those of the last round, on the recorded build; a blocker among them was not resolved, because the leaf had no attempt left.";

/** The spend fields of a result whose schema names no reviewer yet, and of one whose schema does. */
interface KindsBefore {
  planner: InventionSpend;
  builder: InventionSpend;
}
interface SpendBefore {
  spend?: InventionSpend;
  spend_by_kind?: KindsBefore;
}
interface SpendAfter {
  spend?: InventionSpend;
  spend_by_kind?: KindsBefore & { reviewer?: InventionSpend };
}

/** The spend of `runs` runs that cost `usd` together. */
const cost = (usd: number, runs = 1): InventionSpend => ({
  usd,
  runs,
  input_tokens: 10 * runs,
  output_tokens: 5 * runs,
});

const found = (
  severity: LensFinding["severity"],
  summary: string,
  extra: Partial<LensFinding> = {},
): LensFinding => ({
  lens: "contract",
  severity,
  summary,
  evidence: "quoted lines",
  ...extra,
});

const untested = found("blocker", "The empty text has no test.", {
  lens: "coverage",
  file: "src/count.test.ts",
  line: 3,
});
const renamed = found("major", "The exported name differs.");
const vague = found("minor", "A test name is vague.", { lens: "coverage" });

/** A list of `count` items, each made from its index. */
const many = <T>(count: number, item: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => item(index));

const review = (over: Partial<LeafReview> = {}): LeafReview => ({
  rounds: 1,
  blocked: 0,
  lenses: ["contract", "coverage"],
  findings: [],
  ...over,
});

const entry = (
  node_id: string,
  over: Partial<ReviewedEntry> = {},
): ReviewedEntry => ({ node_id, passed: true, ...over });

/** A record text from its sections. */
const recordOf = (...sections: string[]): string =>
  `${sections.join("\n\n")}\n`;

describe("leafReviewSchema", () => {
  const least = review({ lenses: [] });
  const accepts = (value: unknown): boolean =>
    leafReviewSchema.safeParse(value).success;

  it("parses a review with every field and one with only the required ones", () => {
    const full = review({
      rounds: 2,
      blocked: 1,
      findings: [{ ...untested, claim: 1 }, vague],
      spend: cost(1.5, 4),
      notes: ["Lens interfaces: The agent timed out."],
    });
    expect(leafReviewSchema.parse(full)).toEqual(full);
    expect(leafReviewSchema.parse(least)).toEqual(least);
  });

  it("holds 8 lenses, 40 findings and 16 notes of 500 characters, and no more", () => {
    const lenses = (count: number) => many(count, (index) => `lens-${index}`);
    const findings = (count: number) => many(count, () => vague);
    const notes = (count: number) => many(count, () => "n".repeat(500));
    expect(accepts({ ...least, lenses: lenses(8) })).toBe(true);
    expect(accepts({ ...least, findings: findings(40) })).toBe(true);
    expect(accepts({ ...least, notes: notes(16) })).toBe(true);
    expect(accepts({ ...least, lenses: lenses(9) })).toBe(false);
    expect(accepts({ ...least, lenses: ["l".repeat(33)] })).toBe(false);
    expect(accepts({ ...least, findings: findings(41) })).toBe(false);
    expect(accepts({ ...least, notes: notes(17) })).toBe(false);
    expect(accepts({ ...least, notes: ["n".repeat(501)] })).toBe(false);
  });

  it("refuses a round count under 1, a blocked count that is no count and an unknown key", () => {
    expect(accepts({ ...least, rounds: 0 })).toBe(false);
    expect(accepts({ ...least, blocked: -1 })).toBe(false);
    expect(accepts({ ...least, blocked: 0.5 })).toBe(false);
    expect(accepts({ ...least, verdict: "clean" })).toBe(false);
  });

  it("refuses a finding without a lens, with an empty lens or with an unknown key", () => {
    const bare = { severity: "minor", summary: "s", evidence: "e" };
    const holds = (finding: object): boolean =>
      accepts({ ...least, findings: [finding] });
    expect(holds({ ...bare, lens: "facts" })).toBe(true);
    expect(holds(bare)).toBe(false);
    expect(holds({ ...bare, lens: "" })).toBe(false);
    expect(holds({ ...vague, fix: "x" })).toBe(false);
  });
});

describe("addReviewRound", () => {
  const clean = { lenses: ["contract", "coverage"], findings: [], notes: [] };

  it("starts with round 1 and leaves spend and notes out when the round had none", () => {
    const first = addReviewRound(undefined, clean, false);
    expect(first).toEqual(review());
    expect("spend" in first).toBe(false);
    expect("notes" in first).toBe(false);
  });

  it("counts the rounds and the blocked ones, adds the spend and appends the notes", () => {
    const sentBack = {
      lenses: ["coverage"],
      findings: [untested],
      spend: cost(0.5),
      notes: ["Lens contract: The agent timed out."],
    };
    const recorded = {
      lenses: ["contract", "coverage"],
      findings: [renamed],
      spend: cost(0.25, 2),
      notes: ["Lens interfaces: The agent exited with 2."],
    };
    const first = addReviewRound(undefined, sentBack, true);
    expect(first).toEqual({ rounds: 1, blocked: 1, ...sentBack });
    const second = addReviewRound(first, recorded, false);
    expect(second).toEqual({
      rounds: 2,
      blocked: 1,
      lenses: ["contract", "coverage"],
      findings: [renamed],
      spend: { usd: 0.75, runs: 3, input_tokens: 30, output_tokens: 15 },
      notes: [
        "Lens contract: The agent timed out.",
        "Lens interfaces: The agent exited with 2.",
      ],
    });
    expect(leafReviewSchema.safeParse(second).success).toBe(true);
  });

  it("keeps the spend and the notes of an earlier round when a later one had none", () => {
    const paid = { ...clean, spend: cost(0.5), notes: ["a note"] };
    const first = addReviewRound(undefined, paid, false);
    const second = addReviewRound(first, clean, false);
    expect(second.rounds).toBe(2);
    expect(second.spend).toEqual(cost(0.5));
    expect(second.notes).toEqual(["a note"]);
  });

  it("puts the most severe findings first and keeps 40 of them", () => {
    const findings = [
      ...many(30, () => vague),
      ...many(15, () => renamed),
      untested,
    ];
    const kept = addReviewRound(undefined, { ...clean, findings }, false);
    expect(kept.findings).toHaveLength(40);
    expect(kept.findings[0]).toEqual(untested);
    expect(kept.findings.slice(1, 16)).toEqual(many(15, () => renamed));
    expect(kept.findings.slice(16)).toEqual(many(24, () => vague));
    expect(leafReviewSchema.safeParse(kept).success).toBe(true);
  });

  it("cuts a note to 500 characters and keeps the latest 16", () => {
    const long = { ...clean, notes: ["z".repeat(501)] };
    const first = addReviewRound(undefined, long, false);
    expect(first.notes).toEqual([`${"z".repeat(499)}…`]);
    const numbered = many(17, (index) => `note ${index}`);
    const noisy = { ...clean, notes: numbered };
    const second = addReviewRound(first, noisy, false);
    expect(second.notes).toEqual(numbered.slice(1));
    expect(leafReviewSchema.safeParse(second).success).toBe(true);
  });

  it("keeps at most 8 lenses", () => {
    const lenses = many(9, (index) => `lens-${index}`);
    const kept = addReviewRound(undefined, { ...clean, lenses }, false);
    expect(kept.lenses).toEqual(lenses.slice(0, 8));
  });
});

describe("withReviewNote", () => {
  it("appends the note and leaves the review it was given as it was", () => {
    const before = review({ notes: ["first"] });
    const after = withReviewNote(before, "second");
    expect(after).toEqual(review({ notes: ["first", "second"] }));
    expect(before.notes).toEqual(["first"]);
    expect(withReviewNote(review(), "only").notes).toEqual(["only"]);
  });

  it("stays within 16 notes of 500 characters", () => {
    const full = review({ notes: many(16, (index) => `note ${index}`) });
    const noted = withReviewNote(full, "z".repeat(600));
    expect(noted.notes).toHaveLength(16);
    expect(noted.notes?.[0]).toBe("note 1");
    expect(noted.notes?.at(-1)).toBe(`${"z".repeat(499)}…`);
  });
});

describe("reviewNotes", () => {
  const reviewed = review({
    findings: [vague, untested, renamed],
    notes: ["Lens interfaces: The agent timed out."],
  });

  it("lists the findings of a recorded leaf, the most severe first, then its notes", () => {
    const entries = [
      entry("1.1", { review: review() }),
      entry("1.2", { review: reviewed }),
    ];
    expect(reviewNotes(entries)).toEqual([
      "Node 1.2 review (unresolved blocker, coverage): The empty text has no test. (src/count.test.ts:3)",
      "Node 1.2 review (major, contract): The exported name differs.",
      "Node 1.2 review (minor, coverage): A test name is vague.",
      "Node 1.2 review: Lens interfaces: The agent timed out.",
    ]);
  });

  it("keeps the order of the entries", () => {
    const entries = [
      entry("1.2", { review: review({ notes: ["second leaf"] }) }),
      entry("1.1", { review: review({ findings: [renamed] }) }),
    ];
    expect(reviewNotes(entries)).toEqual([
      "Node 1.2 review: second leaf",
      "Node 1.1 review (major, contract): The exported name differs.",
    ]);
  });

  it("adds nothing for a failed entry or an entry without a review", () => {
    const failed = entry("1.1", { passed: false, review: reviewed });
    expect(reviewNotes([failed, entry("1.2")])).toEqual([]);
    expect(reviewNotes([])).toEqual([]);
  });

  it("counts only the last row of a node, whose build replaced the earlier one", () => {
    const earlier = entry("1.2", { review: reviewed });
    const rebuilt = entry("1.2", { review: review({ findings: [renamed] }) });
    expect(reviewNotes([earlier, entry("1.1"), rebuilt])).toEqual([
      "Node 1.2 review (major, contract): The exported name differs.",
    ]);
    const failedLater = entry("1.2", { passed: false });
    expect(reviewNotes([earlier, failedLater])).toEqual([]);
  });
});

describe("leafSpends", () => {
  it("gives the builder spend and the review spend, each undefined when absent", () => {
    const paid = review({ spend: cost(0.5, 3) });
    expect(leafSpends({ spend: cost(1), review: paid })).toEqual([
      cost(1),
      cost(0.5, 3),
    ]);
    expect(leafSpends({ spend: cost(1) })).toEqual([cost(1), undefined]);
    expect(leafSpends({ review: review() })).toEqual([undefined, undefined]);
    expect(leafSpends({})).toEqual([undefined, undefined]);
  });
});

describe("leafCost", () => {
  it("is the builder spend when the leaf had no review or its review cost nothing", () => {
    expect(leafCost({ spend: cost(1, 2) })).toEqual(cost(1, 2));
    const free = { spend: cost(1, 2), review: review() };
    expect(leafCost(free)).toEqual(cost(1, 2));
  });

  it("adds the dollars and tokens of the reviews and keeps the builder's runs", () => {
    const paid = review({ spend: cost(0.5, 4) });
    expect(leafCost({ spend: cost(1, 2), review: paid })).toEqual({
      usd: 1.5,
      runs: 2,
      input_tokens: 60,
      output_tokens: 30,
    });
  });

  it("counts the reviews with no run when the builder reported no spend", () => {
    const paid = review({ spend: cost(0.5, 4) });
    expect(leafCost({ review: paid })).toEqual({ ...cost(0.5, 4), runs: 0 });
  });

  it("is undefined when neither the builder nor the reviews reported a spend", () => {
    expect(leafCost({})).toBeUndefined();
    expect(leafCost({ review: review() })).toBeUndefined();
  });
});

describe("reviewerKind", () => {
  it("is empty without a review spend and without a critic", () => {
    expect(reviewerKind([])).toEqual({});
    const unpaid = reviewerKind([{ spend: cost(1) }, { review: review() }]);
    expect(unpaid).toEqual({});
  });

  it("sums the review spends of the leaves and leaves the builder spends out", () => {
    const kind = reviewerKind([
      { spend: cost(1), review: review({ spend: cost(0.5, 3) }) },
      { spend: cost(2) },
      { review: review({ spend: cost(0.25) }) },
    ]);
    expect(kind).toEqual({
      reviewer: { usd: 0.75, runs: 4, input_tokens: 40, output_tokens: 20 },
    });
  });

  it("counts the critic alone, and beside the reviews", () => {
    expect(reviewerKind([], cost(0.5))).toEqual({ reviewer: cost(0.5) });
    const paid = review({ spend: cost(0.25) });
    expect(reviewerKind([{ review: paid }], cost(0.5))).toEqual({
      reviewer: { usd: 0.75, runs: 2, input_tokens: 20, output_tokens: 10 },
    });
  });

  it("is empty for a spend without a run", () => {
    expect(reviewerKind([], NO_SPEND)).toEqual({});
  });
});

describe("withCriticSpend", () => {
  const kinds = { planner: cost(1), builder: cost(2, 2) };
  const base = { spend: cost(3, 3), spend_by_kind: kinds };

  it("gives the base back without a critic spend, and nothing for no base", () => {
    expect(withCriticSpend(base, undefined)).toBe(base);
    expect(withCriticSpend(false, undefined)).toEqual({});
  });

  it("adds the critic to the spend and makes it the reviewer kind", () => {
    expect(withCriticSpend(base, cost(0.5))).toEqual({
      spend: { usd: 3.5, runs: 4, input_tokens: 40, output_tokens: 20 },
      spend_by_kind: { ...kinds, reviewer: cost(0.5) },
    });
    expect("reviewer" in kinds).toBe(false);
  });

  it("adds the critic to the reviewer kind of the base and keeps every other kind", () => {
    const more = { ...kinds, reviewer: cost(0.25, 2), nested: cost(4) };
    const reviewed = { spend: cost(7.25, 6), spend_by_kind: more };
    expect(withCriticSpend(reviewed, cost(0.5))).toEqual({
      spend: { usd: 7.75, runs: 7, input_tokens: 70, output_tokens: 35 },
      spend_by_kind: {
        planner: cost(1),
        builder: cost(2, 2),
        nested: cost(4),
        reviewer: { usd: 0.75, runs: 3, input_tokens: 30, output_tokens: 15 },
      },
    });
  });

  it("starts from no spend when the base is false", () => {
    expect(withCriticSpend(false, cost(0.5))).toEqual({
      spend: cost(0.5),
      spend_by_kind: {
        planner: NO_SPEND,
        builder: NO_SPEND,
        reviewer: cost(0.5),
      },
    });
  });

  it("spreads into a result whose spend_by_kind names no reviewer, and into one that does", () => {
    const before: SpendBefore = { ...withCriticSpend(base, cost(0.5)) };
    const after: SpendAfter = { ...withCriticSpend(base, cost(0.5)) };
    expect(before).toEqual(after);
    expect(after.spend_by_kind?.reviewer).toEqual(cost(0.5));
  });
});

describe("reviewRecord", () => {
  it("records the rounds, the lenses, each finding with its evidence, and the notes", () => {
    const placed = found("major", "The exported name differs.", {
      file: "src/count.ts",
    });
    const recorded = review({
      rounds: 2,
      blocked: 1,
      findings: [untested, placed, vague],
      notes: ["Lens interfaces: The agent timed out."],
    });
    expect(reviewRecord("1.2", recorded)).toBe(
      recordOf(
        "# Review of node 1.2",
        LEAD_BLOCKER,
        "- rounds: 2\n- rounds that sent the build back: 1\n- lenses of the last round: contract, coverage",
        "## Findings",
        "- blocker, coverage: The empty text has no test. (src/count.test.ts:3)\n  - evidence: quoted lines\n- major, contract: The exported name differs. (src/count.ts)\n  - evidence: quoted lines\n- minor, coverage: A test name is vague.\n  - evidence: quoted lines",
        "## Notes",
        "- Lens interfaces: The agent timed out.",
      ),
    );
  });

  it("says None for no finding and none for no lens, and has no notes section without a note", () => {
    expect(reviewRecord("1.1", review({ lenses: [] }))).toBe(
      recordOf(
        "# Review of node 1.1",
        LEAD,
        "- rounds: 1\n- rounds that sent the build back: 0\n- lenses of the last round: none",
        "## Findings",
        "None.",
      ),
    );
  });

  it("drops the blocker clause of the lead when the findings hold no blocker", () => {
    const text = reviewRecord("1.2", review({ findings: [renamed, vague] }));
    expect(text).toContain(LEAD);
    expect(text).not.toContain("no attempt left");
  });

  it("puts every text on one line, so that no finding or note starts a heading", () => {
    const torn = found("major", "The name\n# differs.", {
      evidence: "line one\n\n## line two",
      file: "src/a\nb.ts",
      line: 7,
    });
    const notes = ["a note\n# over two lines"];
    const text = reviewRecord("1.2", review({ findings: [torn], notes }));
    expect(text).toContain(
      "- major, contract: The name # differs. (src/a b.ts:7)\n  - evidence: line one ## line two",
    );
    expect(text).toContain("## Notes\n\n- a note # over two lines\n");
    const headings = text.split("\n").filter((line) => line.startsWith("#"));
    expect(headings).toEqual([
      "# Review of node 1.2",
      "## Findings",
      "## Notes",
    ]);
  });
});
