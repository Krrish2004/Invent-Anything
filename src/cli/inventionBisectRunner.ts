import { readFile } from "node:fs/promises";

import {
  BISECT_ITEM_TOKEN,
  bisect,
  parseBisectItems,
  usesBisectPoint,
  type Bisection,
} from "../domain/invention/inventionBisect.js";
import {
  bisectRunLines,
  bisectVerdictLine,
} from "../domain/invention/inventionBisectReport.js";
import { err, type Result } from "../domain/result.js";
import { DiffSpawnError } from "./inventionDiffRunner.js";
import { probeOf, runDescribe } from "./inventionBisectRunnerProbes.js";

/** One run of `invention-bisect`: the search between a good and a bad point, with a test command or with a subject against an oracle. The probes are in `./inventionBisectRunnerProbes.js`. */

/** What a run of `invention-bisect` needs; the command fills it from its options. */
export interface BisectSetup {
  /** The test command whose exit code is the verdict; null in the differential mode. */
  readonly test: readonly string[] | null;
  /** The subject of the differential mode; null in the test mode. */
  readonly subject: readonly string[] | null;
  /** The oracle of the differential mode, run once on the file. */
  readonly oracle: readonly string[] | null;
  /** The file the subject and the oracle run on in the differential mode. */
  readonly file: string | null;
  /** Give the file's content on stdin instead of its path as the last argument. */
  readonly stdin: boolean;
  /** The good end, a whole number from 0 whose run passes or matches. */
  readonly good: number;
  /** The bad end; null means the number of items when an items file is named. */
  readonly bad: number | null;
  /** The items file, one item per line; null when no items are named. */
  readonly itemsFile: string | null;
  /** The command printed once at the found point; null when none is named. */
  readonly describe: readonly string[] | null;
  /** The time limit of each run, in milliseconds. */
  readonly timeoutMs: number;
  /** The exit code that means a point cannot be tested. */
  readonly skipStatus: number;
  /** The most probes the search makes. */
  readonly maxRuns: number;
}

const usesItemToken = (argv: readonly string[]): boolean =>
  argv.some((word) => word.includes(BISECT_ITEM_TOKEN));

/** True when a command of the setup names the item token and no items file is named. */
const itemWithoutItems = (
  commands: readonly (readonly string[] | null)[],
  itemsFile: string | null,
): boolean =>
  itemsFile === null &&
  commands.some((argv) => argv !== null && usesItemToken(argv));

/**
 * Why a setup cannot run, or null when it can. An order of the ends that `bisect` refuses
 * (the good end not below the bad end, an end that is not a whole number from 0 up) is left
 * to `bisect`.
 */
export const bisectSetupProblem = (
  setup: BisectSetup,
  items: readonly string[] | null,
): string | null => {
  const { test, subject, oracle, file, bad, itemsFile, describe } = setup;
  if (test !== null && (subject !== null || oracle !== null || file !== null))
    return "give --test, or --subject with --oracle and --file, not both";
  if (test === null && subject === null)
    return "give --test, or --subject with --oracle and --file";
  if (subject !== null && (oracle === null || file === null))
    return "--subject needs --oracle and --file";
  const varying = test ?? subject;
  if (varying !== null && !usesBisectPoint(varying))
    return test !== null
      ? "the test command must hold {n} or {item}, else every run is the same"
      : "the subject command must hold {n} or {item}, else every run is the same";
  if (itemWithoutItems([test, subject, describe], itemsFile))
    return "{item} needs --items";
  if (bad === null && itemsFile === null) return "give --bad or --items";
  if (bad !== null && items !== null && bad > items.length)
    return `the bad end ${bad} is past the ${items.length} items`;
  return null;
};

/** The items of an items file, or why it cannot be read or names no item. */
const readItemsFile = async (
  path: string,
): Promise<Result<string[], string>> => {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    if (cause instanceof Error)
      return err(`cannot read the items file ${path}: ${cause.message}`);
    throw cause;
  }
  return parseBisectItems(text);
};

/** The text of a finished search: the run lines, the describe lines, then the verdict line. */
const report = async (
  setup: BisectSetup,
  items: readonly string[] | null,
  found: Bisection,
): Promise<{ text: string; ok: boolean }> => {
  const describe =
    found.end === "found" ? await runDescribe(setup, items, found.bad) : [];
  const lines = [
    ...bisectRunLines(found, items),
    ...describe,
    bisectVerdictLine(found, items),
  ];
  return { text: lines.join("\n"), ok: found.end === "found" };
};

/** The text of a run that stopped at a command that cannot start: of the test in the test mode, of the subject else. */
const spawnText = (setup: BisectSetup, cause: DiffSpawnError): string =>
  setup.test !== null
    ? cause.message.replace("the subject", "the test")
    : cause.message;

/**
 * Run one search: the items file first, then the setup checks, then the search itself. The
 * text is the lines of the runs, the describe lines and the verdict line as the last line;
 * ok only when the first bad point was found. A command that cannot start ends the run with
 * its message as the text.
 */
export const runBisect = async (
  setup: BisectSetup,
): Promise<{ text: string; ok: boolean }> => {
  let items: readonly string[] | null = null;
  if (setup.itemsFile !== null) {
    const read = await readItemsFile(setup.itemsFile);
    if (!read.ok) return { text: read.error, ok: false };
    items = read.value;
  }
  const problem = bisectSetupProblem(setup, items);
  if (problem !== null) return { text: problem, ok: false };
  const bad = setup.bad ?? items?.length ?? 0;
  try {
    const probe = await probeOf(setup, items);
    if (!probe.ok) return { text: probe.error, ok: false };
    const found = await bisect(setup.good, bad, probe.value, setup.maxRuns);
    if (!found.ok) return { text: found.error, ok: false };
    return await report(setup, items, found.value);
  } catch (cause) {
    if (cause instanceof DiffSpawnError)
      return { text: spawnText(setup, cause), ok: false };
    throw cause;
  }
};
