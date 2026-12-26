import { describe, expect, it } from "vitest";

import {
  REDUCE_BUDGET,
  linesWithEndings,
  reduceLines,
} from "./inventionReduce.js";

const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`);

/** A predicate that fails while the candidate holds every needed line; it records each candidate. */
const needs = (...needed: string[]) => {
  const seen: (readonly string[])[] = [];
  const stillFails = (lines: readonly string[]): Promise<boolean> => {
    seen.push(lines);
    const present = new Set(lines);
    return Promise.resolve(needed.every((line) => present.has(line)));
  };
  return { seen, stillFails };
};

const always = (): Promise<boolean> => Promise.resolve(true);

/** Eight lines of which only `line 7` matters, under a budget. */
const oneCulprit = (budget: number) =>
  reduceLines(numbered(8), needs("line 7").stillFails, budget);

describe("reduceLines", () => {
  it("reduces to the one line that makes the input fail", async () => {
    const { seen, stillFails } = needs("line 7");
    const result = await reduceLines(numbered(8), stillFails);
    // The input, the empty list, then halves: 1-4, 5-8, 5-6, 7-8, 7.
    expect(result).toEqual({ lines: ["line 7"], calls: 7, end: "minimal" });
    expect(seen).toHaveLength(7);
    expect(seen[0]).toEqual(numbered(8));
    expect(seen[1]).toEqual([]);
  });

  it("keeps two lines that fail only together", async () => {
    const { seen, stillFails } = needs("line 3", "line 6");
    const result = await reduceLines(numbered(8), stillFails);
    expect(result.lines).toEqual(["line 3", "line 6"]);
    expect(result.end).toBe("minimal");
    // Parts that passed alone are not tried alone again after a part is removed.
    expect(result.calls).toBe(20);
    expect(seen).toHaveLength(20);
  });

  it("finds scattered lines and keeps their order", async () => {
    const { stillFails } = needs("line 29", "line 4", "line 17");
    const result = await reduceLines(numbered(30), stillFails);
    expect(result.lines).toEqual(["line 4", "line 17", "line 29"]);
    expect(result.end).toBe("minimal");
    expect(result.calls).toBeLessThanOrEqual(REDUCE_BUDGET);
  });

  it("tries the same candidates in the same order every time", async () => {
    const first = needs("line 2", "line 9", "line 13");
    const second = needs("line 2", "line 9", "line 13");
    const one = await reduceLines(numbered(16), first.stillFails);
    const two = await reduceLines(numbered(16), second.stillFails);
    expect(one).toEqual(two);
    expect(one.lines).toEqual(["line 2", "line 9", "line 13"]);
    expect(first.seen).toEqual(second.seen);
  });

  it("tells equal lines apart by their place", async () => {
    const twice = (lines: readonly string[]): Promise<boolean> =>
      Promise.resolve(lines.filter((line) => line === "x").length >= 2);
    const result = await reduceLines(["x", "x", "x", "x"], twice);
    expect(result).toEqual({ lines: ["x", "x"], calls: 5, end: "minimal" });
  });

  it("passes on a rejection of the predicate", async () => {
    const broken = (): Promise<boolean> =>
      Promise.reject(new Error("spawn failed"));
    const reduction = reduceLines(["a"], broken);
    await expect(reduction).rejects.toThrow("spawn failed");
  });
});

describe("reduceLines budget", () => {
  it("stops at the budget with the smallest failing list found so far", async () => {
    expect(await oneCulprit(4)).toEqual({
      lines: ["line 5", "line 6", "line 7", "line 8"],
      calls: 4,
      end: "budget",
    });
    expect(await oneCulprit(3)).toEqual({
      lines: numbered(8),
      calls: 3,
      end: "budget",
    });
    // The one call tries the input; the empty list is not tried any more.
    expect(await oneCulprit(1)).toEqual({
      lines: numbered(8),
      calls: 1,
      end: "budget",
    });
  });

  it("makes at most 500 calls when no budget is given", async () => {
    const lines = numbered(400);
    const everyOther = lines.filter((_, index) => index % 2 === 0);
    const { seen, stillFails } = needs(...everyOther);
    const result = await reduceLines(lines, stillFails);
    expect(REDUCE_BUDGET).toBe(500);
    expect(result).toEqual({ lines, calls: REDUCE_BUDGET, end: "budget" });
    expect(seen).toHaveLength(REDUCE_BUDGET);
  });

  it("makes no call when the budget is zero, negative or not a number", async () => {
    for (const budget of [0, -3, Number.NaN]) {
      const result = await reduceLines(numbered(8), always, budget);
      expect(result).toEqual({ lines: numbered(8), calls: 0, end: "budget" });
    }
  });

  it("rounds a budget down to whole calls", async () => {
    const result = await oneCulprit(2.9);
    expect(result).toEqual({ lines: numbered(8), calls: 2, end: "budget" });
  });

  it("ends with a predicate that changes its answer on every call", async () => {
    let count = 0;
    const flaky = (): Promise<boolean> => {
      count += 1;
      return Promise.resolve(count % 2 === 1);
    };
    const result = await reduceLines(numbered(64), flaky);
    // Odd calls fail: the input, lines 1-32, then the second half each time.
    expect(result).toEqual({ lines: ["line 32"], calls: 13, end: "minimal" });
    expect(count).toBe(13);
  });
});

describe("reduceLines edge inputs", () => {
  it("leaves an input that does not fail alone after one call", async () => {
    const { seen, stillFails } = needs("no such line");
    const result = await reduceLines(numbered(8), stillFails);
    expect(result).toEqual({ lines: numbered(8), calls: 1, end: "passes" });
    expect(seen).toHaveLength(1);
  });

  it("makes no call for an empty list", async () => {
    const { seen, stillFails } = needs("line 1");
    const result = await reduceLines([], stillFails);
    expect(result).toEqual({ lines: [], calls: 0, end: "minimal" });
    expect(seen).toHaveLength(0);
  });

  it("keeps a list of one line when the empty list passes", async () => {
    const result = await reduceLines(["only"], needs("only").stillFails);
    expect(result).toEqual({ lines: ["only"], calls: 2, end: "minimal" });
  });

  it("gives the empty list when even that still fails", async () => {
    const result = await reduceLines(numbered(8), always);
    expect(result).toEqual({ lines: [], calls: 2, end: "minimal" });
  });
});

describe("linesWithEndings", () => {
  it("keeps each line ending so that joining gives the text back", () => {
    expect(linesWithEndings("a\nb\n")).toEqual(["a\n", "b\n"]);
    expect(linesWithEndings("a\nb")).toEqual(["a\n", "b"]);
    expect(linesWithEndings("a\r\n\r\nb")).toEqual(["a\r\n", "\r\n", "b"]);
    expect(linesWithEndings("\n\n")).toEqual(["\n", "\n"]);
    for (const text of ["", "x", "x\n", "\nx", "a\n\nb\n", "a\r\nb\r\n"])
      expect(linesWithEndings(text).join("")).toBe(text);
  });

  it("has no line for an empty text", () => {
    expect(linesWithEndings("")).toEqual([]);
  });

  it("feeds a reduction whose result joins back into a smaller input", async () => {
    const hasBug = (lines: readonly string[]): Promise<boolean> =>
      Promise.resolve(lines.join("").includes("BUG"));
    const lines = linesWithEndings("int a;\nint b;\nBUG\nint c;\n");
    const result = await reduceLines(lines, hasBug);
    expect(result.lines.join("")).toBe("BUG\n");
  });
});
