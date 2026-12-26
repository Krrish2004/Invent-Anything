/** Characters kept of a comment. */
const COMMENT_CUT = 160;
/** White space inside a line; a line break is not one. */
const BLANK = " \t\r\f\v";

/** Runs of white space as one space, none at the ends. */
export const collapse = (text: string): string =>
  text.replace(/\s+/gu, " ").trim();

/** A `#define` before its value is known. */
export interface CHeaderDefine {
  readonly name: string;
  /** The 1-based line of the `#define` in the original text. */
  readonly line: number;
  /** The parameter names of a function-like macro. */
  readonly params?: readonly string[];
  /** The replacement text, collapsed; empty for an include guard. */
  readonly text: string;
  readonly comment?: string;
}

/** A header after the lexical steps of C. */
export interface CHeaderText {
  /** The text with comments and directive lines blanked. Every line break is kept, so an offset still tells the line. */
  readonly code: string;
  /** Every `#define`, in order. */
  readonly defines: readonly CHeaderDefine[];
  /** Comments that follow code on their line, by the offset in `code` just past that code. */
  readonly comments: ReadonlyMap<number, string>;
  /** The 1-based line of an offset in `code`. */
  readonly lineOf: (offset: number) => number;
}

/** Joins each line that ends in a backslash with the next; its line break moves after the joined line, so later lines keep their numbers. */
const joinLines = (text: string): string => {
  const joined: string[] = [];
  let pending = "";
  let owed = 0;
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    if (line.endsWith("\\")) {
      pending += line.slice(0, -1);
      owed += 1;
    } else {
      joined.push(pending + line + "\n".repeat(owed));
      pending = "";
      owed = 0;
    }
  }
  if (owed > 0) joined.push(pending + "\n".repeat(owed - 1));
  return joined.join("\n");
};

/** Offset just past the string or character literal that opens at `open`; one that never closes ends with its line. */
export const literalEnd = (text: string, open: number): number => {
  const quote = text[open];
  let index = open + 1;
  while (index < text.length) {
    const c = text[index];
    if (c === quote) return index + 1;
    if (c === "\n") return index;
    index += c === "\\" ? 2 : 1;
  }
  return text.length;
};

/** A comment line without the stars or slashes that start it. */
const bare = (line: string): string => line.replace(/^\s*(?:\*+|\/+)/u, "");

/** The words of a comment, without its markers and cut when long. */
const commentWords = (body: string): string => {
  const words = collapse(body.split("\n").map(bare).join(" "));
  return words.slice(0, COMMENT_CUT).trimEnd();
};

interface Comment {
  /** Offset just past the comment in the source. */
  readonly end: number;
  readonly words: string;
  /** Line breaks inside the comment. */
  readonly breaks: number;
}

/** The comment that opens at `open`; a block comment that never closes runs to the end. */
const readComment = (source: string, open: number): Comment => {
  if (source[open + 1] === "/") {
    const stop = source.indexOf("\n", open);
    const end = stop < 0 ? source.length : stop;
    const words = commentWords(source.slice(open + 2, end));
    return { end, words, breaks: 0 };
  }
  const close = source.indexOf("*/", open + 2);
  const end = close < 0 ? source.length : close + 2;
  const body = source.slice(open + 2, close < 0 ? source.length : close);
  const breaks = body.split("\n").length - 1;
  return { end, words: commentWords(body), breaks };
};

interface Stripped {
  readonly code: string;
  readonly comments: Map<number, string>;
}

/** Replaces each comment by a space and its line breaks, leaving literals alone, and keeps the comments that follow code. */
const stripComments = (source: string): Stripped => {
  const parts: string[] = [];
  const comments = new Map<number, string>();
  let emitted = 0;
  let from = 0;
  let index = 0;
  /** Offset in the code just past the last code character of the line, or -1 before any. */
  let anchor = -1;
  while (index < source.length) {
    const c = source.charAt(index);
    const next = source[index + 1];
    if (c === "/" && (next === "/" || next === "*")) {
      const comment = readComment(source, index);
      const gap = ` ${"\n".repeat(comment.breaks)}`;
      parts.push(source.slice(from, index), gap);
      emitted += index - from + gap.length;
      if (anchor >= 0 && comment.words !== "" && !comments.has(anchor))
        comments.set(anchor, comment.words);
      if (comment.breaks > 0) anchor = -1;
      index = comment.end;
      from = index;
    } else if (c === '"' || c === "'") {
      index = literalEnd(source, index);
      anchor = emitted + index - from;
    } else {
      if (c === "\n") anchor = -1;
      else if (!BLANK.includes(c)) anchor = emitted + index - from + 1;
      index += 1;
    }
  }
  parts.push(source.slice(from));
  return { code: parts.join(""), comments };
};

const DIRECTIVE = /^\s*#\s*(\w*)/u;
const MACRO = /^\s+([A-Za-z_$][\w$]*)(?:\(([^()]*)\))?/u;

/** Length of a line without the blanks that end it. */
const codeLength = (line: string): number => {
  let end = line.length;
  while (end > 0 && BLANK.includes(line.charAt(end - 1))) end -= 1;
  return end;
};

/** The macro that the text after the word `define` declares, or undefined when it names none. */
const defineOf = (
  rest: string,
  line: number,
  comment: string | undefined,
): CHeaderDefine | undefined => {
  const found = MACRO.exec(rest);
  const name = found?.[1];
  if (found === null || name === undefined) return undefined;
  const params = found[2]
    ?.split(",")
    .map((param) => param.trim())
    .filter((param) => param !== "");
  return {
    name,
    line,
    ...(params !== undefined && { params }),
    text: collapse(rest.slice(found[0].length)),
    ...(comment !== undefined && { comment }),
  };
};

/** Blanks every directive line of the stripped code and reads the `#define` ones. */
const readDirectives = (
  stripped: Stripped,
): { code: string; defines: CHeaderDefine[] } => {
  const defines: CHeaderDefine[] = [];
  const lines = stripped.code.split("\n");
  let start = 0;
  for (const [index, line] of lines.entries()) {
    const found = DIRECTIVE.exec(line);
    if (found?.[1] === "define") {
      const end = codeLength(line);
      const comment = stripped.comments.get(start + end);
      const rest = line.slice(found[0].length, end);
      const define = defineOf(rest, index + 1, comment);
      if (define !== undefined) defines.push(define);
    }
    if (found !== null) lines[index] = " ".repeat(line.length);
    start += line.length + 1;
  }
  return { code: lines.join("\n"), defines };
};

/** The 1-based line of an offset, found among the offsets where the lines start. */
const lineFinder = (code: string): ((offset: number) => number) => {
  const starts = [0];
  for (let at = code.indexOf("\n"); at >= 0; at = code.indexOf("\n", at + 1))
    starts.push(at + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle + 1;
      else high = middle;
    }
    return Math.max(low, 1);
  };
};

/**
 * The lexical steps of C over a header, in their order: a backslash at the end of a line joins the
 * next line; block and line comments are removed, string and character literals respected; and
 * every directive line is taken out of the code, the `#define` ones read. Conditionals are not
 * evaluated: the code of every branch stays. A comment that starts after code on its line is kept,
 * for the macro or the field that code declares. It never throws, and its time is linear.
 */
export const readCHeaderText = (text: string): CHeaderText => {
  const stripped = stripComments(joinLines(text));
  const { code, defines } = readDirectives(stripped);
  const { comments } = stripped;
  return { code, defines, comments, lineOf: lineFinder(code) };
};
