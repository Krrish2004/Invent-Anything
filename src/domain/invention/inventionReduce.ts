/** Pure part of `invention-fuzz` reduction: Zeller's delta debugging (ddmin) over the lines of a failing input. */

/** Predicate calls a reduction makes at most when no budget is given. */
export const REDUCE_BUDGET = 500;

/** Says whether a candidate list of lines still fails. A rejection ends the reduction and is passed on. */
export type StillFails = (lines: readonly string[]) => Promise<boolean>;

export interface Reduction {
  /** The smallest failing list found; the input itself when nothing smaller failed. */
  readonly lines: readonly string[];
  /** Predicate calls made, never more than the budget. */
  readonly calls: number;
  /**
   * Why the search ended. `minimal`: taking any one line away makes the failure go away.
   * `budget`: the calls ran out first. `passes`: the input itself did not fail and was left alone.
   */
  readonly end: "minimal" | "budget" | "passes";
}

type Lines = readonly string[];
type Found = Pick<Reduction, "lines" | "end">;

/** What a probe gives back, without calling the predicate, once the budget is spent. */
const SPENT = "spent";
type Spent = typeof SPENT;
type Probe = (candidate: Lines) => Promise<boolean | Spent>;

interface Round {
  /** The failing list so far, cut into consecutive parts. */
  readonly parts: readonly Lines[];
  /** Whether the parts still have to be tried alone; a part that passed alone is not tried again. */
  readonly untried: boolean;
}

/** The lines of a text, each with its line ending, so that `lines.join("")` is the text again. */
export const linesWithEndings = (text: string): string[] =>
  text.match(/[^\n]*\n|[^\n]+/gu) ?? [];

/** Cut a list into `count` consecutive parts whose sizes differ by at most one; `count` is 1 to the length. */
const split = (lines: Lines, count: number): Lines[] =>
  Array.from({ length: count }, (_, index) =>
    lines.slice(
      Math.floor((index * lines.length) / count),
      Math.floor(((index + 1) * lines.length) / count),
    ),
  );

/** The index of the first of `count` candidates that still fails; -1 when none does. */
const firstFailing = async (
  count: number,
  candidate: (index: number) => Lines,
  probe: Probe,
): Promise<number | Spent> => {
  for (let index = 0; index < count; index += 1) {
    const fails = await probe(candidate(index));
    if (fails === SPENT) return SPENT;
    if (fails) return index;
  }
  return -1;
};

/**
 * One ddmin step: the next round after the first part that still fails alone ("reduce to subset"),
 * else after the first part whose removal still fails ("reduce to complement"); null when neither
 * exists at this granularity.
 */
const narrow = async (
  round: Round,
  probe: Probe,
): Promise<Round | null | Spent> => {
  const { parts } = round;
  const alone = (index: number): Lines => parts[index] ?? [];
  const rest = (index: number): Lines =>
    parts.flatMap((part, other) => (other === index ? [] : part));
  if (round.untried) {
    const found = await firstFailing(parts.length, alone, probe);
    if (found === SPENT) return SPENT;
    const part = found < 0 ? undefined : parts[found];
    if (part !== undefined)
      return { parts: split(part, Math.min(2, part.length)), untried: true };
  }
  // With two parts, the list without one part is the other part, which passed alone.
  if (parts.length <= 2) return null;
  const dropped = await firstFailing(parts.length, rest, probe);
  if (dropped === SPENT) return SPENT;
  if (dropped < 0) return null;
  return {
    parts: parts.filter((_, index) => index !== dropped),
    untried: false,
  };
};

/** Zeller's ddmin from a failing list whose empty list passes; finer parts when a round finds nothing. */
const ddmin = async (lines: Lines, probe: Probe): Promise<Found> => {
  let round: Round = {
    parts: split(lines, Math.min(2, lines.length)),
    untried: true,
  };
  for (;;) {
    const whole = round.parts.flat();
    if (whole.length < 2) return { lines: whole, end: "minimal" };
    const next = await narrow(round, probe);
    if (next === SPENT) return { lines: whole, end: "budget" };
    if (next === null && round.parts.length >= whole.length)
      return { lines: whole, end: "minimal" };
    round = next ?? {
      parts: split(whole, Math.min(whole.length, round.parts.length * 2)),
      untried: true,
    };
  }
};

/**
 * Shrink a failing list of lines with delta debugging. The input is tried first (a list that does
 * not fail is left alone), then the empty list, then ddmin runs. Deterministic: one predicate call
 * at a time, in a fixed order, with no randomness and no clock. At most `budget` calls are made
 * (none for zero, less, or a value that is not a number); the search then ends with what it has.
 */
export const reduceLines = async (
  lines: readonly string[],
  stillFails: StillFails,
  budget = REDUCE_BUDGET,
): Promise<Reduction> => {
  const limit = Number.isNaN(budget) ? 0 : Math.floor(budget);
  let calls = 0;
  const probe: Probe = async (candidate) => {
    if (calls >= limit) return SPENT;
    calls += 1;
    return stillFails(candidate);
  };
  const search = async (): Promise<Found> => {
    if (lines.length === 0) return { lines, end: "minimal" };
    const fails = await probe(lines);
    if (fails === SPENT) return { lines, end: "budget" };
    if (!fails) return { lines, end: "passes" };
    const emptyFails = await probe([]);
    if (emptyFails === SPENT) return { lines, end: "budget" };
    return emptyFails ? { lines: [], end: "minimal" } : ddmin(lines, probe);
  };
  const found = await search();
  return { ...found, calls };
};
