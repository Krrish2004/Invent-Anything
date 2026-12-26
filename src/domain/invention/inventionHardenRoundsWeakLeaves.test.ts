import { describe, expect, it } from "vitest";
import {
  weakAtEnd,
  weakLeaves,
  type HardenRound,
} from "./inventionHardenRounds.js";
import { strengthenBrief } from "./inventionStrengthenBrief.js";

/** A real strengthen brief; with `survivors` 0 it is the brief of a journal row without survivors. */
const briefOf = (node_id: string, title = "Leaf", survivors = 1): string => {
  const brief = strengthenBrief(
    { node_id, title, files: ["src/a.ts"] },
    {
      mutants: 2,
      killed: 0,
      survivors: Array.from({ length: survivors }, (_, i) => ({
        file: "src/a.ts",
        line: i + 1,
        operator: "n->n+1",
      })),
    },
    0.6,
  );
  if (brief === null) throw new Error("expected a strengthen brief");
  return brief;
};

describe("weakLeaves", () => {
  const row = (node_id: string, weak = true) => ({ node_id, weak });

  it("pairs each weak row with the brief its heading names, in row order", () => {
    const first = briefOf("1.2.1", "1.1 helpers");
    const second = briefOf("1.2.2");
    const third = briefOf("1.1");
    const rows = [row("1.2.1"), row("1.2.2", false), row("1.1")];
    expect(weakLeaves(rows, [third, second, first])).toStrictEqual({
      strengthen: [
        { node_id: "1.2.1", brief: first },
        { node_id: "1.1", brief: third },
      ],
      unbriefed: [],
    });
  });

  it("reports a weak row without a brief as unbriefed", () => {
    const brief = briefOf("1.2");
    const rows = [row("1.1"), row("1.2"), row("1.2.1")];
    expect(weakLeaves(rows, [brief, "# Notes"])).toStrictEqual({
      strengthen: [{ node_id: "1.2", brief }],
      unbriefed: ["1.1", "1.2.1"],
    });
  });

  it("does not give the brief of 1.1 to node 1", () => {
    expect(weakLeaves([row("1")], [briefOf("1.1")])).toStrictEqual({
      strengthen: [],
      unbriefed: ["1"],
    });
  });

  it("counts a brief that lists no edit as no brief", () => {
    const empty = briefOf("1.1", "Leaf", 0);
    expect(empty).toContain("# Strengthen the tests of node 1.1 Leaf");
    expect(weakLeaves([row("1.1")], [empty])).toStrictEqual({
      strengthen: [],
      unbriefed: ["1.1"],
    });
  });

  it("takes a leaf once when its row repeats", () => {
    const brief = briefOf("1.1");
    const rows = [row("1.1"), row("1.2"), row("1.1"), row("1.2")];
    expect(weakLeaves(rows, [brief, brief])).toStrictEqual({
      strengthen: [{ node_id: "1.1", brief }],
      unbriefed: ["1.2"],
    });
  });

  it("finds nothing to do when no row is weak", () => {
    const rows = [row("1.1", false)];
    expect(weakLeaves(rows, [briefOf("1.1")])).toStrictEqual({
      strengthen: [],
      unbriefed: [],
    });
  });
});

describe("weakAtEnd", () => {
  /** A round that surveyed `surveyed`, strengthened `strengthened` and left `still_weak` weak. */
  const roundOf = (
    round: number,
    surveyed: string[],
    still_weak: string[],
    strengthened: string[] = [],
  ): HardenRound => ({
    round,
    surveyed,
    weak: [...strengthened, ...still_weak],
    strengthened,
    still_weak,
  });
  const all = ["1.1", "1.2.1", "1.2.2"];

  it("is empty without rounds and after a round that left no leaf weak", () => {
    expect(weakAtEnd([])).toEqual([]);
    expect(weakAtEnd([roundOf(1, all, [])])).toEqual([]);
    expect(weakAtEnd([roundOf(1, all, [], ["1.1"])])).toEqual([]);
  });

  it("is the last round's still weak leaves when that round surveyed every leaf", () => {
    const rounds = [
      roundOf(1, all, ["1.2.1"], ["1.1"]),
      roundOf(2, all, ["1.2.2", "1.1"]),
    ];
    expect(weakAtEnd(rounds)).toEqual(["1.1", "1.2.2"]);
  });

  it("keeps a leaf an earlier round left weak when the run ends on a follow-up round", () => {
    const rounds = [
      roundOf(1, all, ["1.2.1", "1.2.2"], ["1.1"]),
      roundOf(2, ["1.1"], []),
    ];
    expect(weakAtEnd(rounds)).toEqual(["1.2.1", "1.2.2"]);
  });

  it("lists a leaf that is weak again after its strengthening in first-surveyed order", () => {
    const rounds = [
      roundOf(1, all, ["1.2.1", "1.2.2"], ["1.1"]),
      roundOf(2, ["1.1"], ["1.1"]),
    ];
    expect(weakAtEnd(rounds)).toEqual(["1.1", "1.2.1", "1.2.2"]);
  });

  it("takes a leaf's state from the last round that surveyed it", () => {
    const rounds = [
      roundOf(1, all, ["1.2.1"], ["1.1"]),
      roundOf(2, ["1.1"], []),
      roundOf(3, all, [], ["1.2.1"]),
      roundOf(4, ["1.2.1"], ["1.2.1"]),
    ];
    expect(weakAtEnd(rounds.slice(0, 2))).toEqual(["1.2.1"]);
    expect(weakAtEnd(rounds.slice(0, 3))).toEqual([]);
    expect(weakAtEnd(rounds)).toEqual(["1.2.1"]);
  });

  it("names a leaf only a later round surveyed, after the earlier ones", () => {
    const rounds = [
      roundOf(1, ["1.2.2"], ["1.2.2"]),
      roundOf(2, ["1.1"], ["1.1"]),
    ];
    expect(weakAtEnd(rounds)).toEqual(["1.2.2", "1.1"]);
  });
});
