/** Where a line starts or ends: in code, in a block comment, or in a string that spans lines. */
export type Mode = "code" | "block" | '"""' | "'''" | "`";
/** The character that stands in for each hidden character, so every column stays where it was. */
export const MASK = "\u0000";

const closeAt = (line: string, from: number, token: string): number => {
  for (let at = from; at < line.length; at += 1) {
    if (line[at] === "\\" && token.length === 1) at += 1;
    else if (line.startsWith(token, at)) return at + token.length;
  }
  return -1;
};

const skipString = (line: string, at: number): { end: number; mode: Mode } => {
  const triple = ['"""', "'''"].find((token) => line.startsWith(token, at));
  const quote = triple ?? (line[at] as string);
  const end = closeAt(line, at + quote.length, quote);
  if (end >= 0) return { end, mode: "code" };
  if (quote === "`" || triple !== undefined)
    return { end: line.length, mode: quote as Mode };
  return { end: line.length, mode: "code" };
};

/** One line with its comments and strings replaced by `MASK`, given the mode it starts in; `mode` is where the next line starts. */
export const maskLine = (
  line: string,
  start: Mode,
): { masked: string; mode: Mode } => {
  let mode = start;
  let masked = "";
  let at = 0;
  const hide = (end: number): void => {
    masked += MASK.repeat(end - at);
    at = end;
  };
  while (at < line.length) {
    if (mode === "block" || mode === "`" || mode === '"""' || mode === "'''") {
      const end = closeAt(line, at, mode === "block" ? "*/" : mode);
      mode = end >= 0 ? "code" : mode;
      hide(end >= 0 ? end : line.length);
    } else if (line.startsWith("//", at) || line[at] === "#") {
      hide(line.length);
    } else if (line.startsWith("/*", at)) {
      mode = "block";
      hide(at + 2);
    } else if ("\"'`".includes(line[at] as string)) {
      const skipped = skipString(line, at);
      mode = skipped.mode;
      hide(skipped.end);
    } else {
      masked += line[at];
      at += 1;
    }
  }
  return { masked, mode };
};
