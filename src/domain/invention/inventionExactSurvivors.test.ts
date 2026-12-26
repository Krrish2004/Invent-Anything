import { describe, expect, it } from "vitest";

import { inventionSurveyRowSchema } from "./inventionSurveyJournal.js";
import { scoreWithIgnored } from "./inventionMutationScore.js";
import { strengthenBrief } from "./inventionStrengthenBrief.js";

const base = {
  node_id: "1.1",
  build_id: 1,
  at: "2026-01-01T00:00:00Z",
  mutants: 4,
  killed: 2,
  score: 0.5,
  weak: true,
};
const line = "z.string().min(1).max(4000)";
const two = [
  {
    file: "a.ts",
    line: 3,
    operator: "n->n+1",
    column: 16,
    original: "1",
    replacement: "1 + 1",
  },
  {
    file: "a.ts",
    line: 3,
    operator: "n->n+1",
    column: 23,
    original: "4000",
    replacement: "4000 + 1",
  },
];

describe("exact survivors in the journal", () => {
  it("keeps two survivors of one line apart", () => {
    const parsed = inventionSurveyRowSchema.parse({
      ...base,
      survivors: two,
    });
    expect(parsed.survivors).toEqual(two);
  });

  it("parses old rows and old unconfirmed entries without columns", () => {
    const old = {
      ...base,
      survivors: [{ file: "a.ts", line: 3, operator: "n->n+1" }],
      unconfirmed: [
        { file: "a.ts", line: 4, operator: "&&->||", reason: "killed" },
      ],
    };
    expect(inventionSurveyRowSchema.parse(old)).toEqual(old);
  });

  it("round-trips the column on an unconfirmed entry", () => {
    const entry = { ...two[0], reason: "killed" };
    const parsed = inventionSurveyRowSchema.parse({
      ...base,
      unconfirmed: [entry],
    });
    expect(parsed.unconfirmed).toEqual([entry]);
  });
});

describe("the weak brief", () => {
  it("names the column and shows original -> replacement", () => {
    const brief = strengthenBrief(
      { node_id: "1.1", title: "Schema", files: ["a.ts"] },
      { mutants: 4, killed: 2, survivors: [{ ...two[1]!, source: line }] },
      0.9,
    );
    expect(brief).toContain(
      "`a.ts:3:23` changes `n->n+1` (`4000` -> `4000 + 1`)",
    );
  });

  it("keeps the old wording for a survivor without a column", () => {
    const brief = strengthenBrief(
      { node_id: "1.1", title: "Schema", files: ["a.ts"] },
      {
        mutants: 4,
        killed: 2,
        survivors: [{ file: "a.ts", line: 3, operator: "n->n+1" }],
      },
      0.9,
    );
    expect(brief).toContain("`a.ts:3` changes `n->n+1`.");
  });
});

describe("ignore with a column", () => {
  const run = { mutants: 4, killed: 2, survivors: two };
  const entry = { file: "a.ts", line: 3, operator: "n->n+1" };

  it("matches only the named site", () => {
    expect(scoreWithIgnored(run, [{ ...entry, column: 23 }])).toEqual({
      mutants: 3,
      killed: 2,
      ignored: 1,
    });
  });

  it("matches the whole line without a column", () => {
    expect(scoreWithIgnored(run, [entry]).ignored).toBe(2);
  });

  it("matches nothing for a column no survivor has", () => {
    expect(scoreWithIgnored(run, [{ ...entry, column: 1 }]).ignored).toBe(0);
  });
});
