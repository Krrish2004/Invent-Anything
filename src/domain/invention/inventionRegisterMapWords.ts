import { err, ok, type Result } from "../result.js";

/** Characters of a refused line or word that an error quotes. */
const QUOTE_CUT = 80;
/** Largest length of a name whose rule gives no other. */
const NAME_MAX = 64;
/** Largest number a map holds: 64 bits. */
const NUMBER_MAX = (1n << 64n) - 1n;

/** Decimal digits with no leading zero, which C would read as octal, or 1 to 16 hex digits after `0x`. */
const NUMBER = /^(?:0x[0-9a-fA-F]{1,16}|0|[1-9]\d{0,19})$/u;

const NAME_FORMS = {
  lower: { pattern: /^[a-z][a-z0-9_]*$/u, text: "a lower-case C name" },
  upper: { pattern: /^[A-Z][A-Z0-9_]*$/u, text: "an upper-case C name" },
} as const;

/**
 * Words no name may be: the keywords of C11, `asm` and `typeof` (keywords of the GNU dialect the
 * kernel is built in), and `bool`, `true` and `false` (macros of stdbool.h, keywords of C23).
 */
const KEYWORD_LIST =
  "auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while asm typeof bool true false";
const KEYWORDS: ReadonlySet<string> = new Set(KEYWORD_LIST.split(" "));

/** One record line of a register map, cut into its parts. */
export interface MapLine {
  /** The words between the record kind and the source. */
  readonly words: readonly string[];
  /** The text after the `@`, trimmed; empty for a record that has none. */
  readonly source: string;
  /** The 1-based line of the record in its file. */
  readonly line: number;
}

/** A text in double quotes for an error, cut when it is long. */
export const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

/**
 * Why a word is no name of the given form, or undefined for a good one. A name starts with a
 * letter and goes on with letters of its case, digits and `_`; `what` names its role in the error.
 */
export const nameProblem = (
  form: keyof typeof NAME_FORMS,
  what: string,
  word: string,
  max = NAME_MAX,
): string | undefined => {
  if (KEYWORDS.has(word)) return `${what} ${word} is a C keyword`;
  const { pattern, text } = NAME_FORMS[form];
  if (pattern.test(word) && word.length <= max) return undefined;
  return `${what} ${quoted(word)} must be ${text} of at most ${max} characters: a letter, then letters, digits and _`;
};

/** A number word as a bigint of at most 64 bits, or why it is refused; `what` names its role in the error. */
export const numberOf = (
  word: string,
  what: string,
): Result<bigint, string> => {
  if (!NUMBER.test(word))
    return err(
      `${what} ${quoted(word)} is not a number: write decimal digits with no leading zero, or 1 to 16 hex digits after 0x`,
    );
  const value = BigInt(word);
  if (value > NUMBER_MAX) return err(`${what} ${word} is above 64 bits`);
  return ok(value);
};

/** A number word as a size, an offset or a bit number: at most Number.MAX_SAFE_INTEGER. */
export const integerOf = (
  word: string,
  what: string,
): Result<number, string> => {
  const read = numberOf(word, what);
  if (!read.ok) return read;
  if (read.value > BigInt(Number.MAX_SAFE_INTEGER))
    return err(`${what} ${word} is above ${Number.MAX_SAFE_INTEGER}`);
  return ok(Number(read.value));
};

/**
 * Takes a name for the record on `line`, or says which earlier line declared it. `key` describes
 * the name as an error shows it, such as `register CTRL` or `member pad of hdr`.
 */
export const declareOnce = (
  declared: Map<string, number>,
  key: string,
  line: number,
): string | undefined => {
  const first = declared.get(key);
  if (first !== undefined)
    return `${key} is declared twice (first on line ${first})`;
  declared.set(key, line);
  return undefined;
};
