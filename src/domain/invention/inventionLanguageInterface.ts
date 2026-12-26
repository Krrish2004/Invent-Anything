import { cInterface } from "./inventionCInterface.js";
import type { InventionLanguage } from "./inventionLanguageImports.js";

const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

const OPENERS = "([{";
const CLOSERS = ")]}";

/** Index just past the string literal opened at `at`, or `at + 1` when none. */
const skipString = (text: string, at: number): number => {
  const quote = text[at] ?? "";
  if (quote !== '"' && quote !== "'" && quote !== "`") return at + 1;
  let i = at + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1;
  return i + 1;
};

const stripTsComments = (text: string): string =>
  text.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
    (all, literal: string | undefined) =>
      literal ?? (all.startsWith("//") ? "" : " "),
  );

const CONTINUES = /[|&=,<(:?.]$/u;
const CONTINUING_NEXT = /^[|&.?:{]/u;

/** End (exclusive) of a full-text export statement starting at `from`. */
const fullEnd = (text: string, from: number): number => {
  let depth = 0;
  let i = from;
  while (i < text.length) {
    const c = text[i] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (OPENERS.includes(c)) depth += 1;
    else if (CLOSERS.includes(c)) depth -= 1;
    else if (depth <= 0 && c === ";") return i + 1;
    else if (depth <= 0 && c === "\n") {
      const before = text.slice(from, i).trimEnd();
      const after = text.slice(i).trimStart();
      if (!CONTINUES.test(before) && !CONTINUING_NEXT.test(after)) return i;
    }
    i += 1;
  }
  return text.length;
};

/** Index of the first top-level `{`, `=` (not `=>`) or `;` at or after `from`. */
const headEnd = (text: string, from: number): number => {
  let depth = 0;
  let i = from;
  while (i < text.length) {
    const c = text[i] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (depth === 0 && (c === "{" || c === ";")) return i;
    if (
      depth === 0 &&
      c === "=" &&
      !"=>".includes(text[i + 1] ?? "") &&
      !"=!<>".includes(text[i - 1] ?? "")
    )
      return i;
    if ("([".includes(c)) depth += 1;
    else if (")]".includes(c)) depth -= 1;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    i += 1;
  }
  return text.length;
};

const FULL_EXPORT =
  /^export\s+(?:declare\s+)?(?:type|interface)\b|^export\s*[{*]/u;

const atLineStart = (text: string, at: number): boolean => {
  for (let i = at - 1; i >= 0 && text[i] !== "\n"; i -= 1)
    if (!/\s/u.test(text[i] ?? "")) return false;
  return true;
};

const tsInterface = (source: string): string[] => {
  const text = stripTsComments(source);
  const lines: string[] = [];
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(text, i);
      continue;
    }
    if (
      depth === 0 &&
      text.startsWith("export", i) &&
      /^export\b|^export[{*]/u.test(text.slice(i, i + 8)) &&
      atLineStart(text, i)
    ) {
      const end = FULL_EXPORT.test(text.slice(i, i + 80))
        ? fullEnd(text, i)
        : headEnd(text, i);
      lines.push(collapse(text.slice(i, end)));
      i = end;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    i += 1;
  }
  return lines;
};

/** Joins lines from `start` until parens balance and `done` accepts the text so far. */
const gather = (
  lines: readonly string[],
  start: number,
  done: (text: string, balance: number) => boolean,
  openers = OPENERS,
): string => {
  let text = "";
  let balance = 0;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    text += `${line}\n`;
    for (const c of line)
      balance += openers.includes(c) ? 1 : CLOSERS.includes(c) ? -1 : 0;
    if (done(line, balance)) break;
  }
  return collapse(text);
};

const pythonInterface = (text: string): string[] =>
  text.split("\n").flatMap((line, index, lines) => {
    if (/^(?:async\s+)?def\s+[A-Za-z]\w*|^class\s+[A-Za-z]\w*/u.test(line))
      return [
        gather(
          lines,
          index,
          (l, b) => b <= 0 && /:\s*(?:#.*)?$/u.test(l),
        ).replace(/\s*#.*$/u, ""),
      ];
    if (/^__all__\s*=/u.test(line))
      return [gather(lines, index, (_l, b) => b <= 0)];
    return [];
  });

const goInterface = (text: string): string[] =>
  text.split("\n").flatMap((line, index, lines) => {
    const func = /^func\s+(?:\([^)]*\)\s*)?[A-Z]\w*/u.test(line);
    if (func)
      return [
        gather(lines, index, (_l, b) => b <= 0, "(").replace(/\s*\{$/u, ""),
      ];
    if (/^type\s+[A-Z]\w*/u.test(line))
      return [gather(lines, index, (_l, b) => b <= 0)];
    const value = /^(const|var)\s+([A-Z]\w*)([^=]*)/u.exec(line);
    if (value) return [collapse(`${value[1]} ${value[2]}${value[3]}`)];
    return [];
  });

const RUST_ITEM =
  /^\s*pub\s+(?:(?:async|unsafe|const|extern\s+"[^"]*")\s+)*(fn|struct|enum|trait|type|const|static|mod|use)\b/u;

const rustInterface = (text: string): string[] =>
  text.split("\n").flatMap((line, index, lines) => {
    const kind = RUST_ITEM.exec(line)?.[1];
    if (!kind) return [];
    const joined = gather(
      lines,
      index,
      (l) =>
        /[{;]/u.test(l) || (/=/u.test(l) && /^(?:const|static)$/u.test(kind)),
    );
    const cut = /^(?:const|static)$/u.test(kind) ? /[{;=].*$/u : /[{;].*$/u;
    return [collapse(joined.replace(cut, ""))];
  });

export const publicInterface = (
  language: InventionLanguage | null,
  text: string,
): string[] | null => {
  if (language === null) return null;
  const extract = {
    typescript: tsInterface,
    python: pythonInterface,
    go: goInterface,
    rust: rustInterface,
    c: cInterface,
  }[language];
  return extract(text).sort();
};
