import { describe, expect, it } from "vitest";

import {
  BISECT_ITEM_TOKEN,
  BISECT_MAX_ITEMS,
  BISECT_MAX_RUNS,
  BISECT_POINT_TOKEN,
  bisect,
  bisectArgv,
  bisectItem,
  bisectVerdict,
  parseBisectItems,
  usesBisectPoint,
  type Bisection,
  type BisectProbe,
  type BisectVerdict,
} from "./inventionBisect.js";

const run = async (
  good: number,
  bad: number,
  probe: BisectProbe,
  maxRuns = BISECT_MAX_RUNS,
): Promise<Bisection> => {
  const result = await bisect(good, bad, probe, maxRuns);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** The error of a call that is refused, or `accepted` when the call goes through. */
const refusal = async (
  good: number,
  bad: number,
  maxRuns = BISECT_MAX_RUNS,
): Promise<string> => {
  const result = await bisect(good, bad, async () => "good", maxRuns);
  return result.ok ? "accepted" : result.error;
};

/**
 * A probe that is good below `firstBad` and bad at or above it, and that answers `skip` at every
 * point of `skipped`. It records every point it is asked, in order.
 */
const probeOf = (
  firstBad: number,
  skipped: ReadonlySet<number> = new Set(),
): { asked: number[]; probe: BisectProbe } => {
  const asked: number[] = [];
  const probe = async (point: number): Promise<BisectVerdict> => {
    asked.push(point);
    if (skipped.has(point)) return "skip";
    return point < firstBad ? "good" : "bad";
  };
  return { asked, probe };
};

/** A probe whose answer comes from a table; a point the table has no answer for is bad. */
const probeAt = (
  table: ReadonlyMap<number, BisectVerdict>,
): { asked: number[]; probe: BisectProbe } => {
  const asked: number[] = [];
  const probe = async (point: number): Promise<BisectVerdict> => {
    asked.push(point);
    return table.get(point) ?? "bad";
  };
  return { asked, probe };
};

describe("bisect", () => {
  it("finds the first bad point of every point of four ranges", async () => {
    for (const [good, bad] of [
      [0, 1],
      [0, 2],
      [0, 3],
      [5, 15],
    ] as const)
      for (let first = good + 1; first <= bad; first += 1) {
        const { probe } = probeOf(first);
        const found = await run(good, bad, probe);
        expect(found, `${good} to ${bad}, first bad ${first}`).toMatchObject({
          end: "found",
          good: first - 1,
          bad: first,
        });
      }
  });

  it("asks the two ends and then the middle of the range, in that order", async () => {
    const { asked, probe } = probeOf(37);
    const found = await run(0, 100, probe);
    expect(asked).toEqual([0, 100, 50, 25, 37, 31, 34, 35, 36]);
    expect(found).toMatchObject({ end: "found", good: 36, bad: 37 });
    expect(found.runs).toHaveLength(9);
    expect(found.runs[0]).toEqual({ point: 0, verdict: "good" });
  });

  it("searches a range of 2 ** 40 in at most 42 probes", async () => {
    const { asked, probe } = probeOf(2 ** 39);
    const found = await run(0, 2 ** 40, probe);
    // Two probes at the ends, then 40 halvings of a power of two: the bound of 2 + log2(width).
    expect(asked).toHaveLength(42);
    expect(found).toMatchObject({
      end: "found",
      good: 2 ** 39 - 1,
      bad: 2 ** 39,
    });
  });

  it("keeps the middle a whole number at the top of the range", async () => {
    const { asked, probe } = probeOf(2 ** 52);
    const found = await run(0, 2 ** 53 - 1, probe);
    expect(asked.every(Number.isSafeInteger), "whole probes").toBe(true);
    expect(asked).toHaveLength(55);
    expect(found).toMatchObject({
      end: "found",
      good: 2 ** 52 - 1,
      bad: 2 ** 52,
    });
  });
});

describe("bisect ends", () => {
  it("ends at the good end when the test fails there", async () => {
    const { asked, probe } = probeAt(
      new Map([
        [0, "bad"],
        [10, "bad"],
      ]),
    );
    const found = await run(0, 10, probe);
    expect(asked).toEqual([0]);
    expect(found).toEqual({
      end: "good_end_fails",
      good: 0,
      bad: 10,
      runs: [{ point: 0, verdict: "bad" }],
    });
  });

  it("ends at the bad end when the test passes there", async () => {
    const { asked, probe } = probeAt(
      new Map([
        [0, "good"],
        [10, "good"],
      ]),
    );
    const found = await run(0, 10, probe);
    expect(asked).toEqual([0, 10]);
    expect(found).toEqual({
      end: "bad_end_passes",
      good: 0,
      bad: 10,
      runs: [
        { point: 0, verdict: "good" },
        { point: 10, verdict: "good" },
      ],
    });
  });

  it("ends when an end cannot be tested", async () => {
    const goodEnd = probeAt(new Map([[0, "skip"]]));
    expect(await run(0, 10, goodEnd.probe)).toEqual({
      end: "end_untestable",
      good: 0,
      bad: 10,
      runs: [{ point: 0, verdict: "skip" }],
    });
    expect(goodEnd.asked).toEqual([0]);
    const badEnd = probeAt(
      new Map([
        [0, "good"],
        [10, "skip"],
      ]),
    );
    expect(await run(0, 10, badEnd.probe)).toEqual({
      end: "end_untestable",
      good: 0,
      bad: 10,
      runs: [
        { point: 0, verdict: "good" },
        { point: 10, verdict: "skip" },
      ],
    });
    expect(badEnd.asked).toEqual([0, 10]);
  });
});

describe("bisect skipped points", () => {
  it("asks the point above a middle that was skipped", async () => {
    const { asked, probe } = probeOf(13, new Set([16]));
    const found = await run(0, 32, probe);
    expect(asked).toEqual([0, 32, 16, 17, 8, 12, 14, 13]);
    expect(found).toMatchObject({ end: "found", good: 12, bad: 13 });
  });

  it("asks the point below a middle when the point above it was skipped too", async () => {
    const { asked, probe } = probeOf(13, new Set([16, 17]));
    const found = await run(0, 32, probe);
    expect(asked).toEqual([0, 32, 16, 17, 15, 7, 11, 13, 12]);
    expect(found).toMatchObject({ end: "found", good: 12, bad: 13 });
  });

  it("ends between when every point between the ends was skipped", async () => {
    const { asked, probe } = probeOf(3, new Set([1, 2, 3, 4]));
    const found = await run(0, 5, probe);
    expect(asked).toEqual([0, 5, 2, 3, 1, 4]);
    expect(found).toEqual({
      end: "between",
      good: 0,
      bad: 5,
      runs: [
        { point: 0, verdict: "good" },
        { point: 5, verdict: "bad" },
        { point: 2, verdict: "skip" },
        { point: 3, verdict: "skip" },
        { point: 1, verdict: "skip" },
        { point: 4, verdict: "skip" },
      ],
    });
  });
});

describe("bisect run limit", () => {
  it("stops at the run limit with the range it has", async () => {
    const { asked, probe } = probeOf(37);
    const found = await run(0, 100, probe, 5);
    expect(asked).toEqual([0, 100, 50, 25, 37]);
    expect(found).toMatchObject({ end: "budget", good: 25, bad: 37 });
    expect(found.runs).toHaveLength(5);
    // The first bad point is still in the range the report names.
    expect(37).toBeGreaterThan(found.good);
    expect(37).toBeLessThanOrEqual(found.bad);
  });

  it("makes at most the run limit of the search when no limit is given", async () => {
    expect(BISECT_MAX_RUNS).toBe(64);
    const every = new Set(Array.from({ length: 99 }, (_, index) => index + 1));
    const { asked, probe } = probeOf(50, every);
    const found = await run(0, 100, probe);
    expect(asked).toHaveLength(BISECT_MAX_RUNS);
    expect(found).toMatchObject({ end: "budget", good: 0, bad: 100 });
  });

  it("ends between, not at the budget, when no point is left", async () => {
    // Six runs: the two ends and the four points between them, every one skipped. The limit is
    // reached with no probe due, so raising it would change nothing.
    const { asked, probe } = probeOf(3, new Set([1, 2, 3, 4]));
    const found = await run(0, 5, probe, 6);
    expect(asked).toEqual([0, 5, 2, 3, 1, 4]);
    expect(found).toMatchObject({ end: "between", good: 0, bad: 5 });
    expect(found.runs).toHaveLength(6);
  });

  it("refuses an end that is not a whole number from 0 up", async () => {
    for (const end of [
      1.5,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2 ** 53,
    ]) {
      expect(await refusal(end, 10)).toContain("good end");
      expect(await refusal(0, end)).toContain("bad end");
    }
  });

  it("refuses a good end that is not below the bad end", async () => {
    expect(await refusal(5, 5)).toContain("must be below");
    expect(await refusal(7, 3)).toContain("must be below");
  });

  it("refuses a run limit that is not a whole number from 2 up", async () => {
    for (const limit of [1, 0, -2, 2.5, Number.NaN])
      expect(await refusal(0, 10, limit)).toContain("run limit");
  });

  it("probes nothing when it refuses a call", async () => {
    const asked: number[] = [];
    const probe = async (point: number): Promise<BisectVerdict> => {
      asked.push(point);
      return "good";
    };
    for (const result of [
      await bisect(-1, 10, probe),
      await bisect(0, 2.5, probe),
      await bisect(4, 4, probe),
      await bisect(6, 2, probe),
      await bisect(0, 10, probe, 1),
      await bisect(0, 10, probe, 2.5),
    ])
      expect(result.ok).toBe(false);
    expect(asked).toEqual([]);
  });

  it("passes on a rejection of the probe", async () => {
    const broken = (): Promise<BisectVerdict> =>
      Promise.reject(new Error("spawn failed"));
    await expect(bisect(0, 10, broken)).rejects.toThrow("spawn failed");
  });
});

describe("bisectArgv", () => {
  it("replaces the point token in every word that has it, twice included", () => {
    expect(bisectArgv(["cc", "--limit={n}", "{n}-{n}.c"], 150, "")).toEqual([
      "cc",
      "--limit=150",
      "150-150.c",
    ]);
  });

  it("replaces both tokens in the program word and in one word", () => {
    expect(bisectArgv(["run-{n}.sh", "{n}:{item}"], 3, "src/x.c")).toEqual([
      "run-3.sh",
      "3:src/x.c",
    ]);
  });

  it("appends nothing when no word has a token", () => {
    expect(bisectArgv(["sh", "bin/run"], 4, "a.c")).toEqual(["sh", "bin/run"]);
    expect(bisectArgv([], 4, "a.c")).toEqual([]);
  });

  it("puts the item in as it is and reads no token in it again", () => {
    expect(bisectArgv(["{item}"], 1, "$&{n}")).toEqual(["$&{n}"]);
    expect(bisectArgv(["{n}", "{item}"], 0, "")).toEqual(["0", ""]);
  });

  it("leaves the argv it was given unchanged", () => {
    const argv = Object.freeze(["run", BISECT_POINT_TOKEN, BISECT_ITEM_TOKEN]);
    expect(bisectArgv(argv, 2, "a.c")).toEqual(["run", "2", "a.c"]);
    expect(argv).toEqual(["run", "{n}", "{item}"]);
  });

  it("says whether a command holds a token", () => {
    expect(BISECT_POINT_TOKEN).toBe("{n}");
    expect(BISECT_ITEM_TOKEN).toBe("{item}");
    expect(usesBisectPoint(["cc", "--limit={n}"])).toBe(true);
    expect(usesBisectPoint(["--file={item}"])).toBe(true);
    expect(usesBisectPoint(["sh", "bin/run"])).toBe(false);
    expect(usesBisectPoint([])).toBe(false);
  });
});

describe("bisectVerdict", () => {
  it("reads a run: 0 is good, the skip status cannot be tested, the rest is bad", () => {
    const verdict = (code: number | null, timedOut = false): BisectVerdict =>
      bisectVerdict({ code, timedOut }, 125);
    expect(verdict(0)).toBe("good");
    expect(verdict(1)).toBe("bad");
    expect(verdict(125)).toBe("skip");
    expect(verdict(125, true)).toBe("bad");
    expect(bisectVerdict({ code: 125, timedOut: false }, 74)).toBe("bad");
    expect(bisectVerdict({ code: null, timedOut: false }, 125)).toBe("bad");
    expect(bisectVerdict({ code: 0, timedOut: true }, 125)).toBe("bad");
  });
});

describe("parseBisectItems", () => {
  it("reads one item per line, trimmed, and passes over blanks and comments", () => {
    const text = "# a comment\r\n\r\n  src/a.c \r\n\t\r\nsrc/b.c\r\n";
    expect(parseBisectItems(text)).toEqual({
      ok: true,
      value: ["src/a.c", "src/b.c"],
    });
    expect(parseBisectItems("one item")).toEqual({
      ok: true,
      value: ["one item"],
    });
  });

  it("refuses a file that names no item", () => {
    for (const text of ["", "\n", "\r\n", "  \n# only a comment\n"])
      expect(parseBisectItems(text)).toEqual({
        ok: false,
        error: "the items file names no item",
      });
  });

  it("refuses more items than the most", () => {
    const many = parseBisectItems("x\n".repeat(BISECT_MAX_ITEMS + 1));
    expect(many.ok).toBe(false);
    expect(many.ok ? "" : many.error).toContain(String(BISECT_MAX_ITEMS + 1));
    expect(parseBisectItems("x\n".repeat(BISECT_MAX_ITEMS)).ok).toBe(true);
  });
});

describe("bisectItem", () => {
  it("names the last of the first `point` items, and nothing else", () => {
    const items = ["a.c", "b.c", "c.c"];
    expect(bisectItem(items, 1)).toBe("a.c");
    expect(bisectItem(items, 3)).toBe("c.c");
    expect(bisectItem(items, 0)).toBe("");
    expect(bisectItem(items, 4)).toBe("");
    expect(bisectItem(null, 2)).toBe("");
  });
});
