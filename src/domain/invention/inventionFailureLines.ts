/** Most failure lines quoted, and most characters kept when no failure line is found. */
const MAX_LINES = 8;
const MAX_CHARS = 600;

/**
 * Lines that name a failing test in the output of the runners IA supports: node --test (`✖`, TAP
 * `not ok`), vitest and jest (`FAIL`, `×`), pytest (`FAILED`), go (`--- FAIL`), cargo
 * (`test x ... FAILED`) and the C `check.h` (`file:line: CHECK(cond) failed`).
 */
const FAILURE =
  /^\s*(?:✖|×|not ok\b|FAIL\b|FAILED\b|--- FAIL\b)|\.\.\. FAILED\s*$|: CHECK\(.*\) failed$|panicked at/u;

/** Summary headings that are not failures themselves, such as node's `✖ failing tests:`. */
const HEADING = /^\s*✖ failing tests:?\s*$/u;

/** Durations vary between the progress line and the summary line of the same test. */
const withoutDuration = (line: string): string =>
  line.replace(/\s*\(\d+(?:\.\d+)?\s*m?s\)\s*$/u, "").trim();

/**
 * The lines of a test run's output that name what failed, unique and in order, at most
 * {@link MAX_LINES}; the end of the output when no line looks like a failure.
 */
export const failureLines = (output: string): string => {
  const seen = new Set<string>();
  for (const raw of output.split("\n")) {
    if (!FAILURE.test(raw) || HEADING.test(raw)) continue;
    seen.add(withoutDuration(raw));
    if (seen.size >= MAX_LINES) break;
  }
  if (seen.size > 0) return [...seen].join("\n").slice(0, MAX_CHARS);
  const trimmed = output.trim();
  return trimmed.slice(Math.max(0, trimmed.length - MAX_CHARS)).trimStart();
};
