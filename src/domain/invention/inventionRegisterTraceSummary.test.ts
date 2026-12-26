import { describe, expect, it } from "vitest";

import { parseTraceLine } from "./inventionRegisterTrace.js";
import {
  traceSummarizer,
  TRACE_SUMMARY_POLLS,
  TRACE_SUMMARY_REGISTERS,
} from "./inventionRegisterTraceSummary.js";

/** The summary lines of a trace text, every line parsed as the format says. */
const summarized = (text: readonly string[]): string[] => {
  const summarizer = traceSummarizer();
  for (const line of text) {
    const entry = parseTraceLine(line);
    if (!entry.ok) throw new Error(entry.error);
    if (entry.value === null) throw new Error(`the line is blank: ${line}`);
    summarizer.add(entry.value);
  }
  return summarizer.lines();
};

/** The polling lines of a summary, in the order they were printed. */
const polls = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.startsWith("polling:"));

describe("traceSummarizer sections", () => {
  it("prints all four sections of a small trace line for line", () => {
    expect(
      summarized([
        "MARK modeset start",
        "W32 bar0+0x70008 0x80000000",
        "R32 bar0+0x70008 -> 0xc0000000",
        "W32 bar0+0x70008 0x0",
        "R32 bar0+0x44 -> 0x0",
        "R32 bar0+0x44 -> 0x0",
        "R32 bar0+0x44 -> 0x0",
        "MARK modeset done",
        "R32 bar0+0x6014 -> 0x1",
        "R32 bar0+0x6014 -> 0x2",
        "R32 bar0+0x6014 -> 0x1",
        "R32 bar0+0x6014 -> 0x3",
      ]),
    ).toStrictEqual([
      "10 accesses (2 writes, 8 reads) of 3 registers, 2 marks",
      "registers written, in the order of their first write:",
      "  bar0+0x70008 W32: 2 writes (first 0x80000000 at access 1, last 0x0), 1 reads",
      "registers only read, in the order of their first read:",
      "  bar0+0x44 R32: 3 reads, 1 values (0x0 x3)",
      "  bar0+0x6014 R32: 4 reads, 3 values (0x1 x2, 0x2 x1, 0x3 x1)",
      "polling: bar0+0x44 was read 3 times in a row with 0x0, from access 4",
    ]);
  });

  it("leaves out a section that has no line, with its header", () => {
    expect(summarized(["R32 bar0+0x0 -> 0x1"])).toStrictEqual([
      "1 accesses (0 writes, 1 reads) of 1 registers, 0 marks",
      "registers only read, in the order of their first read:",
      "  bar0+0x0 R32: 1 reads, 1 values (0x1 x1)",
    ]);
    expect(summarized(["W32 bar0+0x0 0x1"])).toStrictEqual([
      "1 accesses (1 writes, 0 reads) of 1 registers, 0 marks",
      "registers written, in the order of their first write:",
      "  bar0+0x0 W32: 1 writes (first 0x1 at access 1, last 0x1)",
    ]);
    expect(summarized([])).toStrictEqual([
      "0 accesses (0 writes, 0 reads) of 0 registers, 0 marks",
    ]);
  });

  it("orders the written registers by their first write, not by their first access", () => {
    const lines = summarized([
      "R32 bar0+0x1 -> 0x9",
      "W32 bar0+0x2 0x1",
      "W32 bar0+0x1 0x2",
    ]);
    expect(lines).toStrictEqual([
      "3 accesses (2 writes, 1 reads) of 2 registers, 0 marks",
      "registers written, in the order of their first write:",
      "  bar0+0x2 W32: 1 writes (first 0x1 at access 2, last 0x1)",
      "  bar0+0x1 W32: 1 writes (first 0x2 at access 3, last 0x2), 1 reads",
    ]);
  });

  it("cuts a section after TRACE_SUMMARY_REGISTERS registers", () => {
    const trace: string[] = [];
    for (let offset = 0; offset <= TRACE_SUMMARY_REGISTERS; offset += 1)
      trace.push(`W32 bar0+0x${offset.toString(16)} 0x1`);
    const lines = summarized(trace);
    expect(lines).toHaveLength(TRACE_SUMMARY_REGISTERS + 3);
    expect(lines[0]).toBe(
      `${TRACE_SUMMARY_REGISTERS + 1} accesses (${TRACE_SUMMARY_REGISTERS + 1} writes, 0 reads) of ${TRACE_SUMMARY_REGISTERS + 1} registers, 0 marks`,
    );
    expect(lines[1]).toBe(
      "registers written, in the order of their first write:",
    );
    expect(lines[2]).toBe(
      "  bar0+0x0 W32: 1 writes (first 0x1 at access 1, last 0x1)",
    );
    expect(lines.at(-1)).toBe("  and 1 more registers");
  });
});

describe("traceSummarizer values", () => {
  it("lists at most four values and then ...", () => {
    const counts = [5, 4, 3, 2, 1];
    const trace: string[] = [];
    for (let round = 0; round < 5; round += 1) {
      for (const [index, count] of counts.entries()) {
        if (round < count) trace.push(`R32 bar0+0x0 -> 0x${index}`);
      }
    }
    expect(summarized(trace)).toStrictEqual([
      "15 accesses (0 writes, 15 reads) of 1 registers, 0 marks",
      "registers only read, in the order of their first read:",
      "  bar0+0x0 R32: 15 reads, 5 values (0x0 x5, 0x1 x4, 0x2 x3, 0x3 x2, ...)",
    ]);
  });

  it("lists 16 values with at most four shown", () => {
    const trace: string[] = [];
    for (let value = 0; value < 16; value += 1)
      trace.push(`R32 bar0+0x0 -> 0x${value.toString(16)}`);
    expect(summarized(trace)).toStrictEqual([
      "16 accesses (0 writes, 16 reads) of 1 registers, 0 marks",
      "registers only read, in the order of their first read:",
      "  bar0+0x0 R32: 16 reads, 16 values (0x0 x1, 0x1 x1, 0x2 x1, 0x3 x1, ...)",
    ]);
  });

  it("stops collecting past 16 values and says more than 16 values", () => {
    const trace: string[] = [];
    for (let value = 0; value < 17; value += 1)
      trace.push(`R32 bar0+0x0 -> 0x${value.toString(16)}`);
    trace.push("R32 bar0+0x0 -> 0x99");
    expect(summarized(trace)).toStrictEqual([
      "18 accesses (0 writes, 18 reads) of 1 registers, 0 marks",
      "registers only read, in the order of their first read:",
      "  bar0+0x0 R32: 18 reads, more than 16 values",
    ]);
  });
});

describe("traceSummarizer polling", () => {
  it("needs three reads in a row for a run and none for two", () => {
    expect(
      summarized(["R32 bar0+0x0 -> 0x1", "R32 bar0+0x0 -> 0x1"]),
    ).toStrictEqual([
      "2 accesses (0 writes, 2 reads) of 1 registers, 0 marks",
      "registers only read, in the order of their first read:",
      "  bar0+0x0 R32: 2 reads, 1 values (0x1 x2)",
    ]);
    const three = summarized([
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
    ]);
    expect(polls(three)).toStrictEqual([
      "polling: bar0+0x0 was read 3 times in a row with 0x1, from access 1",
    ]);
  });

  it("keeps a run through a mark between its reads", () => {
    const lines = summarized([
      "R32 bar0+0x0 -> 0x1",
      "MARK waiting",
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
    ]);
    expect(polls(lines)).toStrictEqual([
      "polling: bar0+0x0 was read 3 times in a row with 0x1, from access 1",
    ]);
  });

  it("breaks a run at a write and starts the next one after it", () => {
    const lines = summarized([
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
      "W32 bar0+0x4 0x2",
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
    ]);
    expect(polls(lines)).toStrictEqual([
      "polling: bar0+0x0 was read 3 times in a row with 0x1, from access 4",
    ]);
  });

  it("breaks a run at a read of another value", () => {
    const lines = summarized([
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x1",
      "R32 bar0+0x0 -> 0x2",
      "R32 bar0+0x0 -> 0x2",
      "R32 bar0+0x0 -> 0x2",
    ]);
    expect(polls(lines)).toStrictEqual([
      "polling: bar0+0x0 was read 3 times in a row with 0x2, from access 3",
    ]);
  });

  it("lists the ten longest runs, the longest first and ties by the earlier access", () => {
    const trace: string[] = [];
    for (let register = 0; register < 12; register += 1) {
      const reads = register === 11 ? 6 : 3;
      for (let read = 0; read < reads; read += 1)
        trace.push(`R32 bar0+0x${register.toString(16)} -> 0x${register}`);
    }
    const runs = polls(summarized(trace));
    expect(runs).toHaveLength(TRACE_SUMMARY_POLLS);
    expect(runs[0]).toBe(
      "polling: bar0+0xb was read 6 times in a row with 0x11, from access 34",
    );
    expect(runs[1]).toBe(
      "polling: bar0+0x0 was read 3 times in a row with 0x0, from access 1",
    );
    expect(runs[9]).toBe(
      "polling: bar0+0x8 was read 3 times in a row with 0x8, from access 25",
    );
    expect(runs.some((line) => line.includes("bar0+0x9"))).toBe(false);
    expect(runs.some((line) => line.includes("bar0+0xa"))).toBe(false);
  });
});
