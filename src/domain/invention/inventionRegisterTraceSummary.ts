import {
  registerOf,
  type TraceEntry,
  type TraceWidth,
} from "./inventionRegisterTrace.js";

/** Registers one section of the summary lists at most. */
export const TRACE_SUMMARY_REGISTERS = 200;
/** Polling runs the summary lists at most. */
export const TRACE_SUMMARY_POLLS = 10;
/** Distinct read values one register collects at most. */
const VALUE_LIMIT = 16;
/** Read values one line lists, then ", ...". */
const VALUE_LIST = 4;
/** Reads of one register with one value, back to back, that make a polling run. */
const RUN_MINIMUM = 3;

/** What the summarizer keeps of one register: a small record, never the entries themselves. */
interface RegisterFacts {
  /** The width of the first access to the register, so a line says W32 or R32. */
  width: TraceWidth;
  /** The access number of the first write, 0 when the register was never written. */
  firstWriteAt: number;
  /** The access number of the first read, 0 when the register was never read. */
  firstReadAt: number;
  /** The value of the first write and the value of the last one. */
  firstValue: bigint;
  lastValue: bigint;
  writes: number;
  reads: number;
  /** The read values with their counts; it stops growing past VALUE_LIMIT values. */
  values: Map<bigint, number>;
  tooManyValues: boolean;
}

/** One finished polling run: reads of one register with one value, back to back. */
interface PollRun {
  readonly register: string;
  readonly value: bigint;
  readonly count: number;
  readonly start: number;
}

/** A summary in progress: feed it every entry of a trace in order, then read its lines. */
export interface TraceSummarizer {
  readonly add: (entry: TraceEntry) => void;
  readonly lines: () => string[];
}

const hex = (value: bigint): string => `0x${value.toString(16)}`;

/** Lower first: for the values of a register that were read as often as each other. */
const lowerFirst = (a: bigint, b: bigint): number => {
  if (a < b) return -1;
  return a > b ? 1 : 0;
};

/** The record of one register, made at its first access, with the width of that access. */
const factsOf = (
  registers: Map<string, RegisterFacts>,
  register: string,
  width: TraceWidth,
): RegisterFacts => {
  const found = registers.get(register);
  if (found !== undefined) return found;
  const made: RegisterFacts = {
    width,
    firstWriteAt: 0,
    firstReadAt: 0,
    firstValue: 0n,
    lastValue: 0n,
    writes: 0,
    reads: 0,
    values: new Map(),
    tooManyValues: false,
  };
  registers.set(register, made);
  return made;
};

/** Count one read value; past VALUE_LIMIT values a register stops collecting them. */
const countValue = (facts: RegisterFacts, value: bigint): void => {
  if (facts.tooManyValues) return;
  const count = facts.values.get(value) ?? 0;
  facts.values.set(value, count + 1);
  if (facts.values.size > VALUE_LIMIT) facts.tooManyValues = true;
};

/** One written register: its writes, the first and the last value, its reads when it had any. */
const writeLine = (name: string, facts: RegisterFacts): string => {
  const reads = facts.reads > 0 ? `, ${facts.reads} reads` : "";
  return `  ${name} W${facts.width}: ${facts.writes} writes (first ${hex(facts.firstValue)} at access ${facts.firstWriteAt}, last ${hex(facts.lastValue)})${reads}`;
};

/** The read values of one register by count, most first and ties by the lower value. */
const valueList = (facts: RegisterFacts): string => {
  const sorted = [...facts.values.entries()].sort(
    (a, b) => b[1] - a[1] || lowerFirst(a[0], b[0]),
  );
  const shown = sorted
    .slice(0, VALUE_LIST)
    .map(([value, count]) => `${hex(value)} x${count}`);
  if (sorted.length > VALUE_LIST) shown.push("...");
  return `(${shown.join(", ")})`;
};

/** One register that was only read: its reads and the values the device gave. */
const readLine = (name: string, facts: RegisterFacts): string => {
  const values = facts.tooManyValues
    ? `more than ${VALUE_LIMIT} values`
    : `${facts.values.size} values ${valueList(facts)}`;
  return `  ${name} R${facts.width}: ${facts.reads} reads, ${values}`;
};

/** The lines of one section, cut at TRACE_SUMMARY_REGISTERS with the rest named on one line. */
const capped = (lines: readonly string[]): string[] => {
  if (lines.length <= TRACE_SUMMARY_REGISTERS) return [...lines];
  return [
    ...lines.slice(0, TRACE_SUMMARY_REGISTERS),
    `  and ${lines.length - TRACE_SUMMARY_REGISTERS} more registers`,
  ];
};

/**
 * A summary of a register trace for a planner: one small record per register, never the entries,
 * so a recording of millions of lines costs no more than its registers. `lines` gives the counts,
 * the registers written in the order of their first write, the registers only read with the values
 * they gave, and the polling runs, the ten longest. A section with no line is left out with its
 * header. Accesses are numbered from 1 over the whole input, marks not counted.
 */
export const traceSummarizer = (): TraceSummarizer => {
  const registers = new Map<string, RegisterFacts>();
  const runs: PollRun[] = [];
  let accesses = 0;
  let writes = 0;
  let reads = 0;
  let marks = 0;
  let runRegister = "";
  let runValue = 0n;
  let runCount = 0;
  let runStart = 0;

  /** End the run in progress; a run of RUN_MINIMUM reads or more is kept, the longest ten. */
  const endRun = (): void => {
    if (runCount >= RUN_MINIMUM) {
      runs.push({
        register: runRegister,
        value: runValue,
        count: runCount,
        start: runStart,
      });
      runs.sort((a, b) => b.count - a.count || a.start - b.start);
      if (runs.length > TRACE_SUMMARY_POLLS) runs.length = TRACE_SUMMARY_POLLS;
    }
    runRegister = "";
    runCount = 0;
  };

  const add = (entry: TraceEntry): void => {
    if (entry.kind === "mark") {
      marks += 1;
      return;
    }
    accesses += 1;
    const name = registerOf(entry);
    const facts = factsOf(registers, name, entry.width);
    if (entry.kind === "write") {
      endRun();
      writes += 1;
      if (facts.writes === 0) {
        facts.firstWriteAt = accesses;
        facts.firstValue = entry.value;
      }
      facts.lastValue = entry.value;
      facts.writes += 1;
      return;
    }
    reads += 1;
    if (facts.firstReadAt === 0) facts.firstReadAt = accesses;
    facts.reads += 1;
    countValue(facts, entry.value);
    if (runRegister === name && runValue === entry.value) {
      runCount += 1;
      return;
    }
    endRun();
    runRegister = name;
    runValue = entry.value;
    runCount = 1;
    runStart = accesses;
  };

  const lines = (): string[] => {
    endRun();
    const out = [
      `${accesses} accesses (${writes} writes, ${reads} reads) of ${registers.size} registers, ${marks} marks`,
    ];
    const written = [...registers.entries()]
      .filter(([, facts]) => facts.firstWriteAt > 0)
      .sort((a, b) => a[1].firstWriteAt - b[1].firstWriteAt);
    if (written.length > 0) {
      out.push("registers written, in the order of their first write:");
      out.push(
        ...capped(written.map(([name, facts]) => writeLine(name, facts))),
      );
    }
    const onlyRead = [...registers.entries()]
      .filter(([, facts]) => facts.firstWriteAt === 0)
      .sort((a, b) => a[1].firstReadAt - b[1].firstReadAt);
    if (onlyRead.length > 0) {
      out.push("registers only read, in the order of their first read:");
      out.push(
        ...capped(onlyRead.map(([name, facts]) => readLine(name, facts))),
      );
    }
    for (const run of runs) {
      out.push(
        `polling: ${run.register} was read ${run.count} times in a row with ${hex(run.value)}, from access ${run.start}`,
      );
    }
    return out;
  };

  return { add, lines };
};
