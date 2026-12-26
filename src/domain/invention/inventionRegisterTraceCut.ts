import { err, ok, type Result } from "../result.js";
import {
  parseRegister,
  registerOf,
  TRACE_NOTE_CHARACTERS,
  type TraceAccess,
  type TraceEntry,
  type TraceMark,
} from "./inventionRegisterTrace.js";

/** What to cut out of a register trace, and the policy for the accesses that stay. */
export interface TraceCut {
  /** The text of the MARK that opens the window; without it the window is open from the start. */
  readonly from?: string;
  /** The text of the MARK that closes the window; without it the window stays open. */
  readonly to?: string;
  /** The number of the first access that may stay; accesses are numbered from 1 over the whole input. */
  readonly first?: number;
  /** The number of the last access that may stay. */
  readonly last?: number;
  /** The registers, named as in `bar0+0x70008`, whose accesses are left out. */
  readonly drop: readonly string[];
  /** The mask that the writes of a register get, by register name. */
  readonly masks: ReadonlyMap<string, bigint>;
  /** Keep every read, also one that repeats the read before it. */
  readonly keepRepeats: boolean;
}

/** What a cutter knows once its input has ended. */
export interface TraceCutEnd {
  /** The read that was still held back, if there is one. */
  readonly entries: TraceEntry[];
  /** Accesses fed; marks are not counted. */
  readonly accesses: number;
  /** Accesses returned by feed and finish. */
  readonly kept: number;
  /** Accesses left out because their register is in `drop`. */
  readonly dropped: number;
  /** Reads left out because they repeat the read kept before them. */
  readonly folded: number;
  /** Why the slice is not what was asked for: a marker that was not found, or no access kept. */
  readonly problem?: string;
}

/** A cut in progress: feed it every entry of the trace in order, then finish it. */
export interface TraceCutter {
  /** The entries that are final now, in order: none, one or two. */
  readonly feed: (entry: TraceEntry) => TraceEntry[];
  readonly finish: () => TraceCutEnd;
}

type WindowState = "before" | "open" | "closed";

interface Policy {
  readonly drop: ReadonlySet<string>;
  readonly masks: ReadonlyMap<string, bigint>;
}

/** The drop list and the masks under the names registerOf prints, or the first name refused. */
const policyOf = (cut: TraceCut): Result<Policy, string> => {
  const drop = new Set<string>();
  const masks = new Map<string, bigint>();
  for (const name of cut.drop) {
    const register = parseRegister(name);
    if (!register.ok) return register;
    drop.add(registerOf(register.value));
  }
  for (const [name, mask] of cut.masks) {
    const register = parseRegister(name);
    if (!register.ok) return register;
    masks.set(registerOf(register.value), mask);
  }
  return ok({ drop, masks });
};

const boundProblem = (
  name: string,
  bound: number | undefined,
): string | undefined =>
  bound === undefined || (Number.isSafeInteger(bound) && bound >= 1)
    ? undefined
    : `${name} must be a whole number from 1, not ${bound}`;

/** Why the bounds of a cut are refused, if they are. */
const boundsProblem = ({ first, last }: TraceCut): string | undefined => {
  const above =
    first !== undefined && last !== undefined && first > last
      ? `first ${first} is above last ${last}`
      : undefined;
  return boundProblem("first", first) ?? boundProblem("last", last) ?? above;
};

/** Whether a read repeats the read held back: the same register and width with the same value. */
const repeats = (held: TraceAccess, read: TraceAccess): boolean =>
  held.region === read.region &&
  held.offset === read.offset &&
  held.width === read.width &&
  held.value === read.value;

/**
 * A read with the note x<count> for the equal reads it stands for, after its own note and one space.
 * The own note is cut where the two together would pass the length a note may have.
 */
const counted = (read: TraceAccess, count: number): TraceAccess => {
  if (count < 2) return read;
  const tail = `x${count}`;
  const room = TRACE_NOTE_CHARACTERS - tail.length - 1;
  const own = (read.note ?? "").slice(0, room).trimEnd();
  return { ...read, note: own === "" ? tail : `${own} ${tail}` };
};

/** A write with the mask of the policy when it has none of its own; the mask is cut to the width. */
const masked = (access: TraceAccess, mask: bigint | undefined): TraceAccess =>
  access.kind === "read" || access.mask !== undefined || mask === undefined
    ? access
    : { ...access, mask: mask & ((1n << BigInt(access.width)) - 1n) };

/**
 * A cutter for one register trace: a closure with its own state, fed one entry at a time, so that a
 * recording of millions of lines is never held whole. A cut is refused for a register name that
 * parseRegister refuses, for a `first` or `last` that is not a whole number from 1, and for `first`
 * above `last`.
 *
 * The window is before (only with `from`), open or closed. The MARK whose text equals `from` opens a
 * window that is before; the MARK whose text equals `to` closes an open window; neither of the two
 * stays, and a closed window never opens again. An access is inside when the window is open and its
 * number lies from `first` to `last`; a MARK in an open window stays whatever the bounds.
 *
 * For the accesses inside: one whose register is in `drop` is left out. A write whose register has a
 * mask, and none of its own, gets it. Unless `keepRepeats` is set, a read that repeats the entry kept
 * just before it is left out, and the read that stays gets the note x<count>. A dropped access
 * between two equal reads does not break such a fold; a kept MARK or write does. To know the count,
 * a kept read is held back until an entry comes that does not repeat it, or until finish.
 */
export const traceCutter = (cut: TraceCut): Result<TraceCutter, string> => {
  const policy = policyOf(cut);
  if (!policy.ok) return policy;
  const refused = boundsProblem(cut);
  if (refused !== undefined) return err(refused);
  const { drop, masks } = policy.value;
  const { from, to, first = 1, last = Number.POSITIVE_INFINITY } = cut;
  const tally = { accesses: 0, kept: 0, dropped: 0, folded: 0 };
  let state: WindowState = from === undefined ? "open" : "before";
  let held: TraceAccess | undefined;
  let stands = 0;

  /** The read held back, final now, with the count of the reads it stands for. */
  const release = (): TraceEntry[] => {
    if (held === undefined) return [];
    const read = counted(held, stands);
    held = undefined;
    tally.kept += 1;
    return [read];
  };

  const feedMark = (mark: TraceMark): TraceEntry[] => {
    if (state === "before") {
      if (mark.text === from) state = "open";
      return [];
    }
    if (state === "closed") return [];
    if (mark.text === to) {
      state = "closed";
      return release();
    }
    if (mark.text === from) return [];
    return [...release(), mark];
  };

  const feedAccess = (access: TraceAccess): TraceEntry[] => {
    tally.accesses += 1;
    const number = tally.accesses;
    if (state !== "open" || number < first || number > last) return [];
    const register = registerOf(access);
    if (drop.has(register)) {
      tally.dropped += 1;
      return [];
    }
    if (access.kind === "write" || cut.keepRepeats) {
      tally.kept += 1;
      return [...release(), masked(access, masks.get(register))];
    }
    if (held !== undefined && repeats(held, access)) {
      stands += 1;
      tally.folded += 1;
      return [];
    }
    const final = release();
    held = access;
    stands = 1;
    return final;
  };

  const problemOf = (): string | undefined => {
    if (from !== undefined && state === "before")
      return `the marker ${from} was not found`;
    if (to !== undefined && state === "open")
      return `the marker ${to} was not found`;
    return tally.kept === 0 ? "no access is inside the window" : undefined;
  };

  return ok({
    feed: (entry) =>
      entry.kind === "mark" ? feedMark(entry) : feedAccess(entry),
    finish: () => {
      const entries = release();
      const problem = problemOf();
      return { entries, ...tally, ...(problem !== undefined && { problem }) };
    },
  });
};
