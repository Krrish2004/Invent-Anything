import { err, ok, type Result } from "../result.js";
import { REPORT_CUT } from "./inventionDiff.js";

/** Pure parts of stage attribution: the `--stages` list of `invention-diff` and the report line that names the first stage at fault. */

/** The most stages one list holds. */
export const STAGES_MAX = 16;

const ARGV_MAX_WORDS = 32;
const ARGV_MAX_WORD_LENGTH = 4096;
const NAME = /^[a-z][a-z0-9_-]{0,31}$/u;
const LIST_RULE = `must be a JSON array of 1 to ${STAGES_MAX} stages`;

/** One stage of a pipeline: its name and the command that runs a program as of that stage. */
export interface StageSpec {
  readonly name: string;
  readonly argv: readonly string[];
}

/** What the run of one stage came to against the reference. */
export interface StageResult {
  readonly name: string;
  /** Why the stage differs from the reference; null when it matches. */
  readonly reason: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isWord = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= ARGV_MAX_WORD_LENGTH;

/** The argv rule of `--subject` and `--oracle`, stated again because the domain imports nothing from the CLI. */
const isArgv = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= ARGV_MAX_WORDS &&
  value.every(isWord);

const stageOf = (
  value: unknown,
  position: number,
): Result<StageSpec, string> => {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 2 ||
    !Object.hasOwn(value, "name") ||
    !Object.hasOwn(value, "argv")
  )
    return err(`stage ${position} needs a name and an argv and nothing else`);
  const { name, argv } = value;
  if (typeof name !== "string" || !NAME.test(name))
    return err(
      `stage ${position} needs a name that is a lower-case letter followed by up to 31 lower-case letters, digits, underscores or hyphens`,
    );
  if (!isArgv(argv))
    return err(
      `stage ${position} needs an argv that is a JSON array of 1 to ${ARGV_MAX_WORDS} strings of 1 to ${ARGV_MAX_WORD_LENGTH} characters`,
    );
  return ok({ name, argv });
};

/**
 * The stages of a `--stages` value: a JSON array of 1 to 16 objects in pipeline order, each with
 * exactly the keys `name` and `argv`. A name is a lower-case letter followed by up to 31 lower-case
 * letters, digits, underscores or hyphens, and no two stages share one; an argv is 1 to 32 strings
 * of 1 to 4096 characters. An error is a short sentence without the option name: the caller puts
 * that in front. Stages are counted from 1 in errors.
 */
export const parseStages = (text: string): Result<StageSpec[], string> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return err(LIST_RULE);
  }
  const items: readonly unknown[] = Array.isArray(parsed) ? parsed : [];
  if (items.length < 1 || items.length > STAGES_MAX) return err(LIST_RULE);
  const stages: StageSpec[] = [];
  for (const [index, item] of items.entries()) {
    const stage = stageOf(item, index + 1);
    if (!stage.ok) return stage;
    const { name } = stage.value;
    if (stages.some((earlier) => earlier.name === name))
      return err(`the stage name ${name} is used twice`);
    stages.push(stage.value);
  }
  return ok(stages);
};

/**
 * A reason on one line, cut where the report cuts the outputs of a mismatch (REPORT_CUT), so that
 * a long error message cannot push the rest of the report away.
 */
const shown = (reason: string): string => {
  const line = reason.replace(/\s+/gu, " ").trim();
  return line.length > REPORT_CUT ? line.slice(0, REPORT_CUT) : line;
};

/**
 * The line that goes under a MISMATCH block, two spaces in like the other lines there: the first
 * stage that differs from the reference with its reason, or, when every stage matches, that the
 * fault is after the last stage. The results are in pipeline order; later ones need not be run
 * once one differs.
 */
export const stageLine = (results: readonly StageResult[]): string => {
  for (const { name, reason } of results)
    if (reason !== null)
      return `  first failing stage: ${name} (${shown(reason)})`;
  const last = results.at(-1);
  return last === undefined
    ? "  no stage was run"
    : `  every stage matches; the fault is after stage ${last.name}`;
};
