const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** Blanks comments while keeping string and character literals intact. */
const stripComments = (text: string): string =>
  text.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
    (all, literal: string | undefined) =>
      literal ?? (all.startsWith("//") ? "" : " "),
  );

const DIRECTIVE = /^[ \t]*#(?:[^\n\\]|\\[^\n]|\\\n)*$/gmu;

const defines = (text: string): string[] =>
  [...text.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)/gmu)].map(
    (m) => `#define ${m[1] ?? ""}`,
  );

/** Index just past the `}` matching the `{` at `open`. */
const closeBrace = (text: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j;
    } else if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return text.length;
};

const lastIdentifier = (text: string): string | null => {
  const found = [...text.matchAll(/\w+/gu)].pop();
  return found?.[0] ?? null;
};

const typedefName = (head: string, tail: string): string | null =>
  /\(\s*\*\s*(\w+)\s*\)/u.exec(head)?.[1] ?? lastIdentifier(tail || head);

/** The public line for one top-level declaration, or null when it is private. */
const declaration = (head: string, tail: string): string | null => {
  const text = collapse(head);
  if (text === "" || /^(?:static|_Static_assert)\b/u.test(text)) return null;
  if (/^typedef\b/u.test(text)) {
    const name = typedefName(text, tail);
    return name === null ? null : `typedef ${name}`;
  }
  const tag = /^(?:struct|enum|union)\s+(\w+)$/u.exec(text);
  if (tag !== null && tail !== null) return text;
  const paren = text.indexOf("(");
  const assign = text.indexOf("=");
  if (paren < 0 || (assign >= 0 && assign < paren)) return null;
  return text;
};

const declarations = (text: string): string[] => {
  const lines: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ";") {
      const line = declaration(text.slice(start, i), "");
      if (line !== null) lines.push(line);
      start = i + 1;
      i += 1;
    } else if (c === "{") {
      const head = text.slice(start, i);
      const end = closeBrace(text, i);
      const isType = /^\s*(?:typedef|(?:struct|enum|union)\s+\w+\s*$)/u.test(
        head,
      );
      const semi = isType ? text.indexOf(";", end) : -1;
      const stop = semi < 0 ? end : semi;
      const line = declaration(head, isType ? text.slice(end, stop) : "");
      if (line !== null) lines.push(line);
      start = stop + (semi < 0 ? 0 : 1);
      i = start;
    } else i += 1;
  }
  return lines;
};

/** Public interface of a C file: non-static functions, `#define`s, typedefs and tagged types. */
export const cInterface = (source: string): string[] => {
  const text = stripComments(source);
  return [...defines(text), ...declarations(text.replace(DIRECTIVE, ""))];
};
