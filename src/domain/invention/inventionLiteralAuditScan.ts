/** One comment on one line: its text, and the column of the raw line where the text starts. */
export interface CommentFragment {
  readonly text: string;
  readonly at: number;
}

/**
 * One physical line of a C file. `code` is the line with its comments and its string and character
 * literals replaced by spaces, so it holds exactly the line's code at the line's own columns: an
 * offset in `code` is the column of the raw line, and `code` has the raw line's length. `comments`
 * are the comment fragments of the line, in order; a line that holds nothing but comments has a
 * blank `code`. A `\r\n` pair is read as one line break, so the lines keep their numbers.
 */
export interface ScanLine {
  readonly code: string;
  readonly comments: readonly CommentFragment[];
}

/**
 * The offset just past the string or character literal that opens at `open`, or the offset of the
 * line break that ends an unterminated one. A backslash escapes the character after it; a
 * backslash before a line break is a C splice, so the literal continues on the next line and the
 * end may sit past a line break.
 */
const literalEnd = (source: string, open: number): number => {
  const quote = source.charAt(open);
  let at = open + 1;
  while (at < source.length) {
    const c = source.charAt(at);
    if (c === "\\") {
      const next = source.charAt(at + 1);
      if (next === "") return at;
      at += 2;
    } else if (c === quote) {
      return at + 1;
    } else if (c === "\n") {
      return at;
    } else {
      at += 1;
    }
  }
  return at;
};

/**
 * The lines of one C text, scanned as C: block comments (which may span lines), line comments,
 * string literals and character literals are not code and are kept apart, while preprocessor lines
 * stay code. The scan is one pass over the text, so its time is linear.
 */
export const scanCFile = (text: string): ScanLine[] => {
  const source = text.replaceAll("\r\n", "\n");
  const lines: ScanLine[] = [];
  let code = "";
  let comments: CommentFragment[] = [];
  let open: { text: string; at: number } | null = null;
  let mode: "code" | "block" | "line" = "code";
  let index = 0;
  const close = (): void => {
    if (open !== null) comments.push({ text: open.text, at: open.at });
    open = null;
  };
  const endLine = (): void => {
    close();
    lines.push({ code, comments });
    code = "";
    comments = [];
  };
  const blankLiteral = (from: number, to: number): void => {
    let at = from;
    let nl = source.indexOf("\n", at);
    while (nl !== -1 && nl < to) {
      code += " ".repeat(nl - at);
      endLine();
      at = nl + 1;
      nl = source.indexOf("\n", at);
    }
    code += " ".repeat(to - at);
  };
  while (index < source.length) {
    const c = source.charAt(index);
    const next = source.charAt(index + 1);
    if (mode === "block") {
      if (c === "*" && next === "/") {
        mode = "code";
        code += "  ";
        index += 2;
        close();
      } else if (c === "\n") {
        endLine();
        index += 1;
      } else {
        if (open === null) open = { text: "", at: 0 };
        open.text += c;
        code += " ";
        index += 1;
      }
      continue;
    }
    if (mode === "line") {
      if (c === "\n") {
        mode = "code";
      } else {
        if (open !== null) open.text += c;
        code += " ";
        index += 1;
      }
      continue;
    }
    if (c === "/" && next === "/") {
      code += "  ";
      open = { text: "", at: code.length };
      mode = "line";
      index += 2;
    } else if (c === "/" && next === "*") {
      code += "  ";
      open = { text: "", at: code.length };
      mode = "block";
      index += 2;
    } else if (c === '"' || c === "'") {
      const end = literalEnd(source, index);
      blankLiteral(index, end);
      index = end;
    } else if (c === "\n") {
      endLine();
      index += 1;
    } else {
      code += c;
      index += 1;
    }
  }
  if (code !== "" || comments.length > 0 || open !== null) endLine();
  return lines;
};
