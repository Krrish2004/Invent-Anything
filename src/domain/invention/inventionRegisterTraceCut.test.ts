import { describe, expect, it } from "vitest";

import {
  formatTraceEntry,
  parseTraceLine,
  type TraceAccess,
  type TraceEntry,
  type TraceMark,
  type TraceWidth,
} from "./inventionRegisterTrace.js";
import {
  traceCutter,
  type TraceCut,
  type TraceCutEnd,
} from "./inventionRegisterTraceCut.js";

/** One parsed line; a refusal or a blank line is an error of the test. */
const entry = (line: string): TraceEntry => {
  const result = parseTraceLine(line);
  if (!result.ok) throw new Error(result.error);
  if (result.value === null) throw new Error(`the line is blank: ${line}`);
  return result.value;
};

/** A cut with the policy fields left out of `over`. */
const cut = (over: Partial<TraceCut> = {}): TraceCut => ({
  drop: [],
  masks: new Map<string, bigint>(),
  keepRepeats: false,
  ...over,
});

const write = (
  offset: number,
  value: bigint,
  mask?: bigint,
  width: TraceWidth = 32,
): TraceAccess => ({
  kind: "write",
  width,
  region: "bar0",
  offset,
  value,
  ...(mask !== undefined && { mask }),
});

const read = (offset: number, value: bigint, note?: string): TraceAccess => ({
  kind: "read",
  width: 32,
  region: "bar0",
  offset,
  value,
  ...(note !== undefined && { note }),
});

const mark = (text: string): TraceMark => ({ kind: "mark", text });

interface Cut {
  /** What feed returned in order, then what finish returned. */
  readonly entries: TraceEntry[];
  readonly end: TraceCutEnd;
}

/** Cut the lines: everything feed and finish return, with what finish knows. */
const run = (policy: TraceCut, lines: readonly string[]): Cut => {
  const cutter = traceCutter(policy);
  if (!cutter.ok) throw new Error(cutter.error);
  const fed: TraceEntry[] = [];
  for (const line of lines) fed.push(...cutter.value.feed(entry(line)));
  const end = cutter.value.finish();
  return { entries: [...fed, ...end.entries], end };
};

describe("traceCutter with no option", () => {
  it("returns every entry in order", () => {
    const result = run(cut(), [
      "MARK modeset start",
      "W32 bar0+0x70008 0x80000000",
      "R32 bar0+0x70008 -> 0xc0000000",
      "R32 bar0+0x44 -> 0x1",
      "W32 bar0+0x6014 0x1f & 0xff",
      "MARK modeset end",
    ]);
    expect(result.entries).toStrictEqual([
      mark("modeset start"),
      write(0x70008, 0x80000000n),
      read(0x70008, 0xc0000000n),
      read(0x44, 0x1n),
      write(0x6014, 0x1fn, 0xffn),
      mark("modeset end"),
    ]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 4,
      kept: 4,
      dropped: 0,
      folded: 0,
    });
  });

  it("returns the entries that are final now: none, one or two, in order", () => {
    const cutter = traceCutter(cut());
    if (!cutter.ok) throw new Error(cutter.error);
    expect(cutter.value.feed(read(0, 7n))).toStrictEqual([]);
    const held = read(0, 7n);
    const next = write(1, 1n);
    expect(cutter.value.feed(next)).toStrictEqual([held, next]);
    expect(cutter.value.feed(mark("m"))).toStrictEqual([mark("m")]);
    expect(cutter.value.finish().entries).toStrictEqual([]);
  });
});

describe("traceCutter with markers", () => {
  it("keeps the window between two markers and drops both markers", () => {
    const result = run(cut({ from: "start", to: "end" }), [
      "W32 bar0+0x0 0x1",
      "MARK start",
      "W32 bar0+0x1 0x2",
      "MARK middle",
      "W32 bar0+0x2 0x3",
      "MARK end",
      "W32 bar0+0x3 0x4",
    ]);
    expect(result.entries).toStrictEqual([
      write(1, 2n),
      mark("middle"),
      write(2, 3n),
    ]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 4,
      kept: 2,
      dropped: 0,
      folded: 0,
    });
  });

  it("opens the window at the start with to alone", () => {
    const result = run(cut({ to: "end" }), [
      "W32 bar0+0x0 0x1",
      "MARK end",
      "W32 bar0+0x1 0x2",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n)]);
    expect(result.end.accesses).toBe(2);
    expect(result.end.kept).toBe(1);
  });

  it("does not open the window again at a second from marker", () => {
    const result = run(cut({ from: "start", to: "end" }), [
      "MARK start",
      "W32 bar0+0x0 0x1",
      "MARK end",
      "MARK start",
      "W32 bar0+0x1 0x2",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n)]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 2,
      kept: 1,
      dropped: 0,
      folded: 0,
    });
  });

  it("does not keep a from marker seen while the window is open", () => {
    const result = run(cut({ from: "start", to: "end" }), [
      "MARK start",
      "W32 bar0+0x0 0x1",
      "MARK start",
      "W32 bar0+0x1 0x2",
      "MARK end",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n), write(1, 2n)]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 2,
      kept: 2,
      dropped: 0,
      folded: 0,
    });
  });

  it("closes the window when from and to name the same text", () => {
    const result = run(cut({ from: "x", to: "x" }), [
      "MARK x",
      "W32 bar0+0x0 0x1",
      "MARK x",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n)]);
    expect(result.end.problem).toBeUndefined();
  });

  it("keeps a mark inside the window whatever the bounds", () => {
    const result = run(cut({ from: "start", to: "end", first: 100 }), [
      "MARK start",
      "W32 bar0+0x0 0x1",
      "MARK middle",
      "W32 bar0+0x1 0x2",
      "MARK end",
    ]);
    expect(result.entries).toStrictEqual([mark("middle")]);
    expect(result.end.kept).toBe(0);
    expect(result.end.problem).toBe("no access is inside the window");
  });
});

describe("traceCutter with bounds", () => {
  const FIVE = [
    "W32 bar0+0x0 0x1",
    "W32 bar0+0x1 0x2",
    "W32 bar0+0x2 0x3",
    "W32 bar0+0x3 0x4",
    "W32 bar0+0x4 0x5",
  ];

  it("keeps only the accesses from first to last", () => {
    const result = run(cut({ first: 2, last: 3 }), FIVE);
    expect(result.entries).toStrictEqual([write(1, 2n), write(2, 3n)]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 5,
      kept: 2,
      dropped: 0,
      folded: 0,
    });
  });

  it("keeps every access from first on with last left out", () => {
    expect(run(cut({ first: 4 }), FIVE).entries).toStrictEqual([
      write(3, 4n),
      write(4, 5n),
    ]);
  });

  it("numbers the accesses over the whole input, marks not counted", () => {
    const result = run(cut({ first: 3 }), [
      "MARK a",
      "W32 bar0+0x0 0x1",
      "MARK b",
      "W32 bar0+0x1 0x2",
      "W32 bar0+0x2 0x3",
    ]);
    expect(result.entries).toStrictEqual([mark("a"), mark("b"), write(2, 3n)]);
    expect(result.end.accesses).toBe(3);
    expect(result.end.kept).toBe(1);
  });
});

describe("traceCutter policy", () => {
  it("leaves out the registers of the drop list and counts them", () => {
    const result = run(cut({ drop: ["bar0+0x1"] }), [
      "W32 bar0+0x0 0x1",
      "W32 bar0+0x1 0x2",
      "R32 bar0+0x1 -> 0x3",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n)]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 3,
      kept: 1,
      dropped: 2,
      folded: 0,
    });
  });

  it("gives a write the mask of the policy and keeps an own mask", () => {
    const result = run(cut({ masks: new Map([["bar0+0x1", 0xffn]]) }), [
      "W32 bar0+0x1 0x1",
      "W32 bar0+0x1 0x2 & 0x3",
      "W32 bar0+0x2 0x4",
    ]);
    expect(result.entries).toStrictEqual([
      write(1, 1n, 0xffn),
      write(1, 2n, 0x3n),
      write(2, 4n),
    ]);
  });

  it("cuts a policy mask to the width of the write", () => {
    const result = run(cut({ masks: new Map([["bar0+0x0", 0x1ffn]]) }), [
      "W8 bar0+0x0 0x1",
    ]);
    expect(result.entries).toStrictEqual([write(0, 1n, 0xffn, 8)]);
  });

  it("keeps every read with keepRepeats", () => {
    const result = run(cut({ keepRepeats: true }), [
      "R32 bar0+0x0 -> 0x7",
      "R32 bar0+0x0 -> 0x7",
      "R32 bar0+0x0 -> 0x7",
    ]);
    expect(result.entries).toStrictEqual([
      read(0, 7n),
      read(0, 7n),
      read(0, 7n),
    ]);
    expect(result.end.folded).toBe(0);
    expect(result.end.kept).toBe(3);
  });
});

describe("traceCutter folding", () => {
  it("folds five equal reads to one with the note x5", () => {
    const result = run(cut(), Array(5).fill("R32 bar0+0x0 -> 0x7"));
    expect(result.entries).toStrictEqual([read(0, 7n, "x5")]);
    expect(result.end).toStrictEqual({
      entries: [read(0, 7n, "x5")],
      accesses: 5,
      kept: 1,
      dropped: 0,
      folded: 4,
    });
  });

  it("puts the count after the own note of the read", () => {
    const result = run(cut(), Array(5).fill("R32 bar0+0x0 -> 0x7 # seen"));
    expect(result.entries).toStrictEqual([read(0, 7n, "seen x5")]);
  });

  it("cuts the own note so a folded note stays at most 80 characters", () => {
    const long = `R32 bar0+0x0 -> 0x7 # ${"a".repeat(80)}`;
    const result = run(cut(), Array(5).fill(long));
    const [kept] = result.entries;
    if (kept === undefined || kept.kind !== "read") throw new Error("no read");
    expect(kept.note).toBe(`${"a".repeat(77)} x5`);
    const parsed = parseTraceLine(formatTraceEntry(kept));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.value).toStrictEqual(kept);
  });

  it("breaks a fold with a write, with a mark and with another value", () => {
    expect(
      run(cut(), [
        "R32 bar0+0x0 -> 0x7",
        "W32 bar0+0x1 0x1",
        "R32 bar0+0x0 -> 0x7",
      ]).entries,
    ).toStrictEqual([read(0, 7n), write(1, 1n), read(0, 7n)]);
    expect(
      run(cut(), ["R32 bar0+0x0 -> 0x7", "MARK m", "R32 bar0+0x0 -> 0x7"])
        .entries,
    ).toStrictEqual([read(0, 7n), mark("m"), read(0, 7n)]);
    const values = run(cut(), [
      "R32 bar0+0x0 -> 0x7",
      "R32 bar0+0x0 -> 0x8",
      "R32 bar0+0x0 -> 0x7",
    ]);
    expect(values.entries).toStrictEqual([
      read(0, 7n),
      read(0, 8n),
      read(0, 7n),
    ]);
    expect(values.end.folded).toBe(0);
  });

  it("breaks a fold with a read of another width", () => {
    const result = run(cut(), ["R32 bar0+0x0 -> 0x7", "R16 bar0+0x0 -> 0x7"]);
    expect(result.entries).toStrictEqual([
      read(0, 7n),
      { ...read(0, 7n), width: 16 },
    ]);
    expect(result.end.folded).toBe(0);
  });

  it("does not break a fold with a dropped access", () => {
    const result = run(cut({ drop: ["bar0+0x1"] }), [
      "R32 bar0+0x0 -> 0x7",
      "W32 bar0+0x1 0x1",
      "R32 bar0+0x0 -> 0x7",
    ]);
    expect(result.entries).toStrictEqual([read(0, 7n, "x2")]);
    expect(result.end).toStrictEqual({
      entries: [read(0, 7n, "x2")],
      accesses: 3,
      kept: 1,
      dropped: 1,
      folded: 1,
    });
  });

  it("returns a fold still held at the end from finish", () => {
    const cutter = traceCutter(cut());
    if (!cutter.ok) throw new Error(cutter.error);
    cutter.value.feed(read(0, 7n));
    cutter.value.feed(read(0, 7n));
    expect(cutter.value.finish().entries).toStrictEqual([read(0, 7n, "x2")]);
  });

  it("releases a held read when the window closes", () => {
    const result = run(cut({ to: "end" }), ["R32 bar0+0x0 -> 0x7", "MARK end"]);
    expect(result.entries).toStrictEqual([read(0, 7n)]);
    expect(result.end.kept).toBe(1);
  });
});

describe("traceCutter counts and problems", () => {
  it("counts every access fed, kept, dropped and folded over a whole window", () => {
    const result = run(cut({ from: "start", to: "end", drop: ["bar0+0x9"] }), [
      "W32 bar0+0x0 0x1",
      "MARK start",
      "R32 bar0+0x0 -> 0x2",
      "R32 bar0+0x0 -> 0x2",
      "W32 bar0+0x9 0x3",
      "R32 bar0+0x0 -> 0x2",
      "MARK end",
      "W32 bar0+0x1 0x4",
    ]);
    expect(result.entries).toStrictEqual([read(0, 2n, "x3")]);
    expect(result.end).toStrictEqual({
      entries: [],
      accesses: 6,
      kept: 1,
      dropped: 1,
      folded: 2,
    });
    expect(Object.hasOwn(result.end, "problem")).toBe(false);
  });

  it("names a marker that was not found", () => {
    expect(
      run(cut({ from: "modeset start" }), ["W32 bar0+0x0 0x1"]).end.problem,
    ).toBe("the marker modeset start was not found");
    expect(
      run(cut({ from: "start", to: "end" }), ["MARK start"]).end.problem,
    ).toBe("the marker end was not found");
  });

  it("says no access is inside the window when none was kept", () => {
    expect(
      run(cut({ from: "start", to: "end" }), ["MARK start", "MARK end"]).end
        .problem,
    ).toBe("no access is inside the window");
    expect(
      run(cut({ drop: ["bar0+0x0"] }), ["W32 bar0+0x0 0x1"]).end.problem,
    ).toBe("no access is inside the window");
    expect(run(cut({ first: 5 }), ["W32 bar0+0x0 0x1"]).end.problem).toBe(
      "no access is inside the window",
    );
  });

  it("names the from problem before the to and the kept problems", () => {
    expect(run(cut({ from: "a", to: "b" }), []).end.problem).toBe(
      "the marker a was not found",
    );
  });
});

describe("traceCutter refusals", () => {
  it("refuses a register name that parseRegister refuses", () => {
    const drop = traceCutter(cut({ drop: ["Bar0"] }));
    if (drop.ok) throw new Error("the cut was accepted");
    expect(drop.error).toContain("is not a register");
    const masks = traceCutter(cut({ masks: new Map([["0bar+0x0", 1n]]) }));
    if (masks.ok) throw new Error("the cut was accepted");
    expect(masks.error).toContain("is not a register");
  });

  it("refuses a first or a last that is not a whole number from 1", () => {
    for (const bound of [
      { first: 0 },
      { first: 1.5 },
      { first: -1 },
      { last: 0 },
      { last: 2.5 },
    ]) {
      const result = traceCutter(cut(bound));
      if (result.ok) throw new Error("the cut was accepted");
      expect(result.error).toContain("must be a whole number from 1");
    }
  });

  it("refuses a first above a last", () => {
    const result = traceCutter(cut({ first: 5, last: 3 }));
    if (result.ok) throw new Error("the cut was accepted");
    expect(result.error).toBe("first 5 is above last 3");
  });
});
