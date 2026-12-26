/** Most requirement sentences taken from one goal, the longest one kept and the shortest one counted. */
const MAX_SENTENCES = 40;
const SENTENCE_LIMIT = 400;
const MIN_SENTENCE = 3;

const LINE_BREAK = /\r\n?|\n/u;
const LIST_MARKER = /^\s*(?:[-*]|\d+\.)\s+/u;
/** White space after a full stop, exclamation mark or question mark, unless `e.g.` or `i.e.` ends there; or a semicolon before white space or the end of the block. */
const SENTENCE_BREAK = /(?<=[.!?])(?<!\b(?:e\.g|i\.e)\.)\s+|;(?:\s+|$)/iu;
const LETTER = /\p{L}/u;
/** Stands in for a semicolon that ends no sentence while a block is split; a goal given on a command line cannot hold it. */
const HELD = "\u0000";

/** Text on one line: every run of white space becomes one space. */
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The blocks of a goal, each without its list marker: a blank line or a list marker at the start of a line starts a new block, and any other line break is a soft wrap, read as a space. */
const blocksOf = (goal: string): string[] => {
  const blocks: string[] = [];
  let open = false;
  for (const line of goal.split(LINE_BREAK)) {
    const text = line.replace(LIST_MARKER, "").trim();
    const joins = open && text !== "" && !LIST_MARKER.test(line);
    if (joins) blocks.push(`${blocks.pop() ?? ""} ${text}`);
    else if (text !== "") blocks.push(text);
    open = text !== "";
  }
  return blocks;
};

/** `text` with each semicolon inside parentheses or a backtick span replaced by `HELD`, so that it ends no sentence. */
const holdInner = (text: string): string => {
  let depth = 0;
  let code = false;
  let out = "";
  for (const char of text) {
    if (char === "`") code = !code;
    else if (!code && char === "(") depth += 1;
    else if (!code && char === ")" && depth > 0) depth -= 1;
    out += char === ";" && (code || depth > 0) ? HELD : char;
  }
  return out;
};

/** Every sentence of a goal, in order and each on one line; a fragment of fewer than 3 characters or without a letter is none. */
const sentencesOf = (goal: string): string[] =>
  blocksOf(goal)
    .flatMap((block) => holdInner(block).split(SENTENCE_BREAK))
    .map((part) => oneLine(part.replaceAll(HELD, ";")))
    .filter((part) => part.length >= MIN_SENTENCE && LETTER.test(part));

/**
 * The requirement sentences of a goal, in order: at most 40, each on one line and cut to 400 characters. A sentence ends at a full stop, exclamation mark or question mark before white space, at a semicolon before white space (the semicolon is dropped), at a blank line and before a list item; `e.g.` and `i.e.` end none, and neither does a semicolon inside parentheses or a backtick span.
 * A single line break is a soft wrap and reads as a space. A list marker at the start of a line (a dash, a star, a number with a dot) is dropped, and so is a fragment of fewer than 3 characters or without a letter.
 */
export const requirementSentences = (goal: string): string[] =>
  sentencesOf(goal)
    .slice(0, MAX_SENTENCES)
    .map((part) => part.slice(0, SENTENCE_LIMIT).trimEnd());

/** How many sentences of a goal come after the first 40, which `requirementSentences` leaves out and nothing checks; 0 for a goal of 40 or fewer. */
export const uncheckedRequirements = (goal: string): number =>
  Math.max(0, sentencesOf(goal).length - MAX_SENTENCES);
