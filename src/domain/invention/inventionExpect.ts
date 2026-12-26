import { err, ok, type Result } from "../result.js";

/** Characters of output the matcher scans across chunk boundaries. */
export const EXPECT_WINDOW_CHARACTERS = 64 * 1024;
/** Characters of output kept for failure messages. */
export const EXPECT_TAIL_CHARACTERS = 4000;

export interface Expectation {
  /** Feed one chunk of output; returns true once the pattern has matched. */
  feed(chunk: string): boolean;
  readonly matched: boolean;
  /** The last 4000 characters fed so far. */
  tail(): string;
}

const lastCharacters = (text: string, count: number): string =>
  text.length > count ? text.slice(text.length - count) : text;

/**
 * Compile `pattern` (a JavaScript regular expression, `u` and `m` flags) into
 * an incremental matcher. A match may span chunks: the last 64 KiB of output
 * is rescanned on every chunk, so memory stays bounded for endless streams.
 * An invalid pattern is returned as an error message, never thrown.
 */
export const createExpectation = (
  pattern: string,
): Result<Expectation, string> => {
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "mu");
  } catch (error) {
    return err(
      `Invalid pattern: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let window = "";
  let tail = "";
  let matched = false;
  return ok({
    feed(chunk: string): boolean {
      if (matched) return true;
      tail = lastCharacters(tail + chunk, EXPECT_TAIL_CHARACTERS);
      window = lastCharacters(window + chunk, EXPECT_WINDOW_CHARACTERS);
      matched = regex.test(window);
      return matched;
    },
    get matched() {
      return matched;
    },
    tail: () => tail,
  });
};
