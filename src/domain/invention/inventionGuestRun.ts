import { err, ok, type Result } from "../result.js";

/** Guest test results one run records; a guest that reports more is looping. */
export const GUEST_TEST_LIMIT = 512;
/** Characters kept of a serial line that has not ended yet; a longer report line is cut there. */
const LINE_KEPT = 400;
/** Malformed lines kept; the characters kept of each, and shown of a failure text; the reasons a report names before it counts the rest. */
const MALFORMED_KEPT = 5;
const TEXT_CUT = 200;
const FAILURES_SHOWN = 8;
const MAX_EXIT_CODE = 255;
const PAST_LIMIT = ` (past the limit of ${GUEST_TEST_LIMIT} guest tests)`;
const TEST_NAME = /^[A-Za-z0-9._-]{1,64}$/u;
const TEST_LINE = /^TEST ([A-Za-z0-9._-]{1,64}) (?:(ok)|FAIL(?: (.*))?)$/su;
const EXIT_LINE = /^EXIT (\d{1,3})$/u;

/** One guest test, as the serial output reported it. */
export interface GuestTestResult {
  readonly name: string;
  readonly ok: boolean;
  /** Why it failed: the text after `FAIL`, or `reported twice`. */
  readonly text?: string;
}

/** What the guest test protocol remembers between two chunks of serial output. */
export interface GuestRunState {
  /** The start of the serial line still being received. */
  readonly pending: string;
  /** One result per test name, in the order of the first reports. */
  readonly results: readonly GuestTestResult[];
  /** The code of the first `EXIT <code>` line, or null. */
  readonly exit: number | null;
  /** Lines that start with `TEST ` or `EXIT ` and do not fit: the first five, cut to 200 characters. */
  readonly malformed: readonly string[];
}

interface GuestRunReport {
  readonly passed: boolean;
  readonly lines: string[];
  readonly failures: string[];
}

/** The state before any serial output. */
export const GUEST_RUN_START: GuestRunState = {
  pending: "",
  results: [],
  exit: null,
  malformed: [],
};

const withoutCr = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

const cut = (text: string): string => text.slice(0, TEXT_CUT);

/** The text with every control character but the tab spelled out, as the boot report spells serial lines. */
const visible = (text: string): string =>
  Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;
    const plain = (code >= 32 && code !== 127) || character === "\t";
    return plain ? character : `\\x${code.toString(16).padStart(2, "0")}`;
  }).join("");

/** The state with one more entry among the lines that do not fit; only the first few are kept. */
const refused = (state: GuestRunState, entry: string): GuestRunState =>
  state.malformed.length >= MALFORMED_KEPT
    ? state
    : { ...state, malformed: [...state.malformed, entry] };

const failed = (name: string, text = ""): GuestTestResult =>
  text === "" ? { name, ok: false } : { name, ok: false, text };

/** The state after a line that starts with `TEST `: a new result, a name reported again, or a line that does not fit. A new name past the limit is kept among those lines, so it cannot vanish: it could be the one that failed. */
const withTest = (state: GuestRunState, line: string): GuestRunState => {
  const found = TEST_LINE.exec(line.trimEnd());
  const name = found?.[1];
  if (found === null || name === undefined) return refused(state, cut(line));
  const { results } = state;
  if (results.some((result) => result.name === name))
    return {
      ...state,
      results: results.map((result) =>
        result.name === name ? failed(name, "reported twice") : result,
      ),
    };
  if (results.length >= GUEST_TEST_LIMIT)
    return refused(state, `${cut(line)}${PAST_LIMIT}`);
  const result =
    found[2] === "ok" ? { name, ok: true } : failed(name, found[3]);
  return { ...state, results: [...results, result] };
};

/** The state after a line that starts with `EXIT `: the first code from 0 to 255 is kept. */
const withExit = (state: GuestRunState, line: string): GuestRunState => {
  const digits = EXIT_LINE.exec(line.trimEnd())?.[1];
  if (digits === undefined || Number(digits) > MAX_EXIT_CODE)
    return refused(state, cut(line));
  return state.exit === null ? { ...state, exit: Number(digits) } : state;
};

const withLine = (state: GuestRunState, line: string): GuestRunState => {
  if (line.startsWith("TEST ")) return withTest(state, line);
  return line.startsWith("EXIT ") ? withExit(state, line) : state;
};

/**
 * The guest test protocol, fed with the serial output chunk by chunk. A test inside the guest reports
 * with one whole serial line, `TEST <name> ok` or `TEST <name> FAIL <text>` (the name 1 to 64 letters,
 * digits, `.`, `_` and `-`; the text may be left out); a machine with no debug-exit device ends its
 * run with `EXIT <code>` (0 to 255; the first one counts). A line counts once, when its line end
 * arrives, wherever the chunks were cut; CR LF ends it as LF does. A name reported again becomes a
 * failure. Any other line that starts with `TEST ` or `EXIT ` is kept as malformed, and so is a new
 * name after GUEST_TEST_LIMIT results, which is not recorded.
 */
export const feedGuestRun = (
  state: GuestRunState,
  chunk: string,
): GuestRunState => {
  const pieces = chunk.split("\n");
  let next = state;
  let pending = state.pending;
  for (const piece of pieces.slice(0, -1)) {
    next = withLine(next, withoutCr((pending + piece).slice(0, LINE_KEPT)));
    pending = "";
  }
  pending = (pending + (pieces.at(-1) ?? "")).slice(0, LINE_KEPT);
  return { ...next, pending };
};

/**
 * Parse a guest test list (`tests/boot_<name>.tests`): the names that must report, one per line;
 * blank lines and lines starting with `#` are skipped. An error reads `file:line: message` for the
 * first bad line: no test name, a name listed twice, or more names than one run records. A list
 * with no name is refused, because it could never fail.
 */
export const parseGuestTests = (
  text: string,
  file: string,
): Result<string[], string> => {
  const lines = new Map<string, number>();
  for (const [index, raw] of text.split("\n").entries()) {
    const name = raw.trim();
    if (name === "" || name.startsWith("#")) continue;
    const at = `${file}:${index + 1}`;
    const first = lines.get(name);
    if (!TEST_NAME.test(name))
      return err(
        `${at}: ${JSON.stringify(cut(name))} is not a test name: write one name per line, 1 to 64 letters, digits, ., _ and -`,
      );
    if (first !== undefined)
      return err(`${at}: ${name} is listed twice (first on line ${first})`);
    if (lines.size >= GUEST_TEST_LIMIT)
      return err(`${at}: a run records at most ${GUEST_TEST_LIMIT} tests`);
    lines.set(name, index + 1);
  }
  if (lines.size === 0) return err(`${file}: it names no test`);
  return ok([...lines.keys()]);
};

const resultLine = ({ name, ok: passed, text }: GuestTestResult): string => {
  if (passed) return `guest test ${name}: ok`;
  const why = text === undefined ? "" : ` ${visible(cut(text))}`;
  return `guest test ${name}: FAIL${why}`;
};

/** The first reasons as they are, then one entry that counts the rest. */
const capped = (reasons: string[]): string[] => {
  const rest = reasons.length - FAILURES_SHOWN;
  const shown = reasons.slice(0, FAILURES_SHOWN);
  return rest > 0 ? [...shown, `more guest failures: ${rest}`] : shown;
};

/**
 * What the guest tests of a finished run come to; `expected` is the test list, or null when any one
 * result is enough. The lines: `guest test <name>: ok` or `guest test <name>: FAIL <text>` per result,
 * in order; `guest test <name>: never reported` per listed name without a result; `guest test <name>:
 * not in the list` per result the list does not name; `no guest test reported` when nothing reported
 * and no line says so yet; `malformed guest line: <line>` per malformed line. `failures` holds the
 * failing lines for the closing line of the boot report: the first eight and one entry that counts
 * the rest, because IA keeps only the end of a test's output.
 */
export const guestRunReport = (
  state: GuestRunState,
  expected: readonly string[] | null,
): GuestRunReport => {
  const { results } = state;
  const reported = new Set(results.map((result) => result.name));
  const listed = new Set(expected ?? []);
  const missing = (expected ?? [])
    .filter((name) => !reported.has(name))
    .map((name) => `guest test ${name}: never reported`);
  const unlisted = results
    .filter((result) => expected !== null && !listed.has(result.name))
    .map((result) => `guest test ${result.name}: not in the list`);
  const none = results.length === 0 && missing.length === 0;
  const others = [
    ...missing,
    ...unlisted,
    ...(none ? ["no guest test reported"] : []),
    ...state.malformed.map((line) => `malformed guest line: ${visible(line)}`),
  ];
  const failing = results.filter((result) => !result.ok).map(resultLine);
  return {
    passed: failing.length === 0 && others.length === 0,
    lines: [...results.map(resultLine), ...others],
    failures: capped([...failing, ...others]),
  };
};

/** The exit rule of a machine that reports its status with an `EXIT <code>` line: undefined without one, a pass only for code 0. */
export const guestExitResult = (
  state: GuestRunState,
): Result<string, string> | undefined => {
  if (state.exit === null) return undefined;
  const text = `guest exit code ${state.exit}`;
  return state.exit === 0 ? ok(text) : err(text);
};
