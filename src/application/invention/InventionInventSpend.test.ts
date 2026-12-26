import { describe, expect, it } from "vitest";
import {
  spendByKindSchema,
  type NestedRun,
} from "../../domain/invention/inventionNestedRuns.js";
import {
  spendByKind,
  spentSoFar,
  type NestedTally,
} from "./InventionInventSpend.js";

const spend = (usd: number) => ({
  usd,
  runs: 1,
  input_tokens: 0,
  output_tokens: 0,
});

const NONE = { usd: 0, runs: 0, input_tokens: 0, output_tokens: 0 };

/** One run of the nested invention in `mm`, with a spend when it has one. */
const run = (usd?: number): NestedRun => ({
  node_id: "1.1",
  path: "mm",
  pinned: false,
  moved: true,
  ...(usd !== undefined && { spend: spend(usd) }),
});

interface TallyInput {
  readonly planned?: readonly number[];
  readonly dispatched?: readonly number[];
  readonly nested?: readonly NestedRun[];
}

const tallyOf = (input: TallyInput = {}): NestedTally => {
  const { planned = [], dispatched = [], nested } = input;
  return {
    planned: planned.map((usd) => ({ spend: spend(usd) })),
    dispatched: dispatched.map((usd) => ({ spend: spend(usd) })),
    refusals: new Map<string, string>(),
    replans: { previous: new Map(), counts: new Map() },
    cancelled: false,
    ...(nested !== undefined && { nested: [...nested] }),
  } as unknown as NestedTally;
};

// The first two cases are the cases of `spendByKind` in InventionInventTally.test.ts: a tally
// without nested rows reports the same numbers as before.
describe("spend without nested rows", () => {
  it("splits planner and builder spend, adding up to the total", () => {
    const tally = tallyOf({ planned: [0.5, 0.25], dispatched: [0.125] });
    const split = spendByKind(tally);
    expect(split.planner).toMatchObject({ usd: 0.75, runs: 2 });
    expect(split.builder).toMatchObject({ usd: 0.125, runs: 1 });
    expect(split.planner.usd + split.builder.usd).toBe(spentSoFar(tally).usd);
  });

  it("gives zeros for a kind that never ran", () => {
    const split = spendByKind(tallyOf({ planned: [0.5] }));
    expect(split.builder).toEqual(NONE);
  });

  it("totals every planner and builder run", () => {
    const tally = tallyOf({ planned: [0.5, 0.25], dispatched: [0.125] });
    expect(spentSoFar(tally)).toEqual({ ...NONE, usd: 0.875, runs: 3 });
    expect(spentSoFar(tallyOf())).toEqual(NONE);
  });

  it("has no nested key", () => {
    const split = spendByKind(tallyOf({ planned: [0.5], dispatched: [1] }));
    expect(Object.keys(split)).toEqual(["planner", "builder"]);
    expect(spendByKindSchema.safeParse(split).success).toBe(true);
  });

  it("skips an entry without a spend", () => {
    const tally = tallyOf({ planned: [0.5] });
    tally.planned.push({ node_id: "1", attempts: 1, decided: null });
    expect(spentSoFar(tally)).toEqual({ ...NONE, usd: 0.5, runs: 1 });
  });
});

describe("spend with nested rows", () => {
  it("adds the spend of every nested run to the total", () => {
    const tally = tallyOf({
      planned: [0.5],
      dispatched: [0.25],
      nested: [run(1), run(0.125)],
    });
    expect(spentSoFar(tally)).toEqual({ ...NONE, usd: 1.875, runs: 4 });
  });

  it("reports the nested spend under nested, the three adding up to the total", () => {
    const tally = tallyOf({
      planned: [0.5],
      dispatched: [0.25],
      nested: [run(1), run(0.125)],
    });
    const split = spendByKind(tally);
    expect(split.planner).toEqual({ ...NONE, usd: 0.5, runs: 1 });
    expect(split.builder).toEqual({ ...NONE, usd: 0.25, runs: 1 });
    expect(split.nested).toEqual({ ...NONE, usd: 1.125, runs: 2 });
    expect(
      split.planner.usd + split.builder.usd + (split.nested?.usd ?? 0),
    ).toBe(spentSoFar(tally).usd);
    expect(spendByKindSchema.safeParse(split).success).toBe(true);
  });

  it("counts a nested run without a spend as none", () => {
    const tally = tallyOf({ planned: [0.5], nested: [run(), run(0.25)] });
    expect(spentSoFar(tally).usd).toBe(0.75);
    expect(spendByKind(tally).nested).toEqual({ ...NONE, usd: 0.25, runs: 1 });
    // A row is enough for the key: the run happened, it only cost nothing.
    expect(spendByKind(tallyOf({ nested: [run()] })).nested).toEqual(NONE);
  });

  it("has no nested key while the list is empty", () => {
    const tally = tallyOf({ planned: [0.5], nested: [] });
    expect("nested" in spendByKind(tally)).toBe(false);
    expect(Object.keys(spendByKind(tally))).toEqual(["planner", "builder"]);
    expect(spentSoFar(tally).usd).toBe(0.5);
  });

  it("sees rows pushed after the tally was made", () => {
    const tally = tallyOf({ dispatched: [0.25] });
    expect("nested" in spendByKind(tally)).toBe(false);
    tally.nested = [...(tally.nested ?? []), run(2)];
    expect(spentSoFar(tally).usd).toBe(2.25);
    expect(spendByKind(tally).nested?.usd).toBe(2);
  });
});
