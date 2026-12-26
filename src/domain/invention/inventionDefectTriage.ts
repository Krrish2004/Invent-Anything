import type { DefectRow } from "./inventionDefects.js";

/** Pure part of defect triage that reads a report of `invention-diff` or `invention-fuzz`: the failing cases it names and whether it names them all. */

/** One failing case read from a report. */
export interface TriagedCase {
  /** The corpus path as the report prints it, or `seed <n>`. */
  readonly case: string;
  readonly kind: DefectRow["kind"];
  readonly reason: string;
  readonly stage?: string;
  readonly input?: string;
  readonly reduced?: string;
}

/** The runner a report is from. */
type Runner = "diff" | "fuzz";

/** What a report says. */
interface Triage {
  readonly cases: TriagedCase[];
  /** True when the text names every failing case of its run, so that a case it does not name passed. */
  readonly complete: boolean;
  /** The runner the text is from, when it shows: only the fuzzer counts and names seeds. */
  readonly finder?: Runner;
}

type Draft = { -readonly [Key in keyof TriagedCase]: TriagedCase[Key] };

/** What the lines that name no case say about the run. */
interface Marks {
  /** The failing cases that the tally lines count. */
  failing: number;
  tallies: number;
  /** A tally counts seeds. */
  seeds: boolean;
  /** The text says that it leaves failing cases out, or holds a headline that cannot be read. */
  partial: boolean;
}

/**
 * A headline of the differential runner. The reasons are those of `compareRuns` and `fuzzOutcome`;
 * the file is all that stands before the last of them, so a path may hold a colon and a space. A
 * headline may follow other text and a colon, as it does in the reason of a failed rebuild.
 */
const MISMATCH =
  /(?:^|: )(?:MISMATCH|FAILED) (.+): (timed out|exit codes differ(?:; first difference at line \d+)?|first difference at line \d+)$/u;
const GENERATOR = /(?:^|: )GENERATOR FAILED (seed \d+): (.+)$/u;
const UNREAD = /^(?:MISMATCH|FAILED|GENERATOR FAILED) /u;
const STAGE = /^ {2}first failing stage: (\S+) \(/u;
const INPUT = /^ {2}input: (.+)$/u;
const REDUCED = /^ {2}reduced input: (.+)$/u;
const TALLY =
  /^(\d+) of (\d+) (cases|seeds) match(?:, (\d+) expected failures?)?$/u;
const MORE = /^\.\.\. and \d+ more failing cases$/u;
const STOPPED = /^stopped (?:after|at) /u;
const SEED = /^seed \d+$/u;

const kindOf = (reason: string): DefectRow["kind"] => {
  if (reason === "timed out") return "timeout";
  if (reason.includes("exit codes differ")) return "exit";
  return reason.startsWith("first difference at line ") ? "output" : "other";
};

/** The case that a headline names; undefined for any other line. */
const headlineOf = (line: string): Draft | undefined => {
  const [, seed, why] = GENERATOR.exec(line) ?? [];
  if (seed !== undefined && why !== undefined)
    return { case: seed, kind: "generator", reason: why };
  const [, file, reason] = MISMATCH.exec(line) ?? [];
  if (file === undefined || reason === undefined) return undefined;
  return { case: file, kind: kindOf(reason), reason };
};

/** Add what an indented line under a headline says about its case; what was found first is kept. */
const addDetail = (draft: Draft, line: string): void => {
  const stage = STAGE.exec(line)?.[1];
  const input = INPUT.exec(line)?.[1];
  const reduced = REDUCED.exec(line)?.[1];
  if (stage !== undefined) draft.stage ??= stage;
  if (input !== undefined) draft.input ??= input;
  if (reduced !== undefined) draft.reduced ??= reduced;
};

/** Note what a line that names no case says: a tally, or that the text does not name every failing case. */
const mark = (marks: Marks, line: string): void => {
  const [, matched, total, noun, expected] = TALLY.exec(line) ?? [];
  if (matched !== undefined && total !== undefined) {
    marks.tallies += 1;
    marks.failing += Number(total) - Number(matched) - Number(expected ?? 0);
    if (noun === "seeds") marks.seeds = true;
  } else if (MORE.test(line) || STOPPED.test(line) || UNREAD.test(line)) {
    marks.partial = true;
  }
};

/** The runner a text is from; undefined for a text with no case and no tally. */
const finderOf = (
  names: readonly string[],
  marks: Marks,
): Runner | undefined => {
  if (marks.seeds || names.some((name) => SEED.test(name))) return "fuzz";
  return names.length > 0 || marks.tallies > 0 ? "diff" : undefined;
};

/**
 * The failing cases that a report of `invention-diff` or `invention-fuzz` names, each once: the
 * first headline of a case wins, and a stage, an input or a reduced input found later is added.
 *
 * The text is complete when it has a tally line (`<m> of <n> cases match` or `seeds match`), does
 * not say that it leaves cases out (`... and <n> more failing cases`) or that the run stopped,
 * holds no headline that cannot be read, and names at least as many cases as its tallies count:
 * a plain run and the fuzzer print five failing cases and count them all. Only then did a case
 * that the text does not name pass.
 */
export const triageReport = (text: string): Triage => {
  const cases = new Map<string, Draft>();
  const marks: Marks = {
    failing: 0,
    tallies: 0,
    seeds: false,
    partial: false,
  };
  let block: Draft | undefined;
  for (const line of text.split(/\r?\n/u)) {
    if (line.startsWith("  ")) {
      if (block !== undefined) addDetail(block, line);
      continue;
    }
    const named = headlineOf(line);
    if (named === undefined) {
      block = undefined;
      mark(marks, line);
    } else {
      block = cases.get(named.case) ?? named;
      cases.set(block.case, block);
    }
  }
  const finder = finderOf([...cases.keys()], marks);
  const allNamed = cases.size >= marks.failing;
  return {
    cases: [...cases.values()],
    complete: marks.tallies > 0 && !marks.partial && allNamed,
    ...(finder !== undefined && { finder }),
  };
};
