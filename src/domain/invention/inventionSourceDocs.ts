import type { InventionLanguage } from "./inventionLanguageImports.js";
import { publicInterface } from "./inventionLanguageInterface.js";

/** One public API line with the doc comment attached to it, if any. */
export type ExportDoc = { signature: string; doc: string | null };

const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();
const orNull = (text: string): string | null => {
  const clean = collapse(text);
  return clean === "" ? null : clean;
};

const blockText = (raw: string): string | null =>
  orNull(
    raw
      .replace(/^\s*\/\*+/u, "")
      .replace(/\*+\/\s*$/u, "")
      .split("\n")
      .map((line) => line.replace(/^\s*\*+ ?/u, ""))
      .join(" "),
  );

const prefixed = (lines: readonly string[], marker: RegExp): string | null =>
  orNull(lines.map((line) => line.replace(marker, "")).join(" "));

/** The comment lines (matching `marker`) directly above `index`, skipping `skip` lines. */
const linesAbove = (
  lines: readonly string[],
  index: number,
  marker: RegExp,
  skip?: RegExp,
): string[] => {
  const found: string[] = [];
  for (let i = index - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (skip?.test(line) === true) continue;
    if (!marker.test(line)) break;
    found.unshift(line);
  }
  return found;
};

const tsDocAbove = (lines: readonly string[], index: number): string | null => {
  const end = (lines[index - 1] ?? "").trim();
  if (!end.endsWith("*/")) return null;
  for (let i = index - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (line.startsWith("/**"))
      return blockText(lines.slice(i, index).join("\n"));
    if (line.startsWith("/*")) return null;
  }
  return null;
};

const pyQuoted = /^[rRuU]?("""|''')([\s\S]*?)\1/u;

const pyDocAfter = (lines: readonly string[], index: number): string | null => {
  let balance = 0;
  let i = index;
  for (; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    for (const c of line)
      balance += "([{".includes(c) ? 1 : ")]}".includes(c) ? -1 : 0;
    if (balance <= 0 && /:\s*(?:#.*)?$/u.test(line)) break;
  }
  const rest = lines
    .slice(i + 1)
    .join("\n")
    .trimStart();
  return orNull(pyQuoted.exec(rest)?.[2] ?? "");
};

const NAMES: Record<InventionLanguage, RegExp> = {
  typescript:
    /^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|namespace)\s+([\w$]+)/u,
  python: /^(?:async\s+)?(?:def|class)\s+(\w+)/u,
  go: /^(?:func\s+(?:\(\s*\w*\s*\*?(\w+)[^)]*\)\s*)?|(?:type|const|var)\s+)([A-Z]\w*)/u,
  c: /^(?:#\s*define\s+(\w+)|typedef\s+(\w+)|(?:struct|enum|union)\s+(\w+)\s*(?:\{|$)|(?!(?:static|return|typedef|struct|enum|union)\b)[A-Za-z_][\w\s*]*?\b(\w+)\s*\()/u,
  rust: /^\s*pub\s+(?:(?:async|unsafe|const|extern\s+"[^"]*")\s+)*(?:fn|struct|enum|trait|type|const|static|mod|use)\s+([\w:]+)/u,
};

const keyOf = (language: InventionLanguage, line: string): string | null => {
  const match = NAMES[language].exec(line);
  return match === null ? null : match.slice(1).filter(Boolean).join(".");
};

const docFor = (
  language: InventionLanguage,
  lines: readonly string[],
  index: number,
): string | null => {
  if (language === "typescript") return tsDocAbove(lines, index);
  if (language === "python") return pyDocAfter(lines, index);
  if (language === "c")
    return (
      tsDocAbove(lines, index) ??
      prefixed(linesAbove(lines, index, /^\/\//u), /^\/\/ ?/u)
    );
  if (language === "go")
    return prefixed(linesAbove(lines, index, /^\/\//u), /^\/\/ ?/u);
  return prefixed(linesAbove(lines, index, /^\/\/\//u, /^#\[/u), /^\/\/\/ ?/u);
};

/** Pairs each public API line with the doc comment attached to its declaration. */
export const exportDocs = (
  language: InventionLanguage | null,
  text: string,
): ExportDoc[] => {
  const signatures = publicInterface(language, text);
  if (language === null || signatures === null) return [];
  const lines = text.split("\n");
  const declared = new Map<string, (string | null)[]>();
  lines.forEach((line, index) => {
    const key = keyOf(language, line);
    if (key === null) return;
    declared.set(key, [
      ...(declared.get(key) ?? []),
      docFor(language, lines, index),
    ]);
  });
  return signatures.map((signature) => {
    const key = keyOf(language, signature);
    const queue = key === null ? undefined : declared.get(key);
    return { signature, doc: queue?.shift() ?? null };
  });
};

const ATTACHED =
  /^(?:export|async\s+function|function|class|const|let|var|interface|type|enum)\b/u;

const tsFileDoc = (text: string): string | null => {
  const body = text.replace(/^#![^\n]*\n/u, "").trimStart();
  const match = /^\/\*\*[\s\S]*?\*\//u.exec(body);
  if (match === null) return null;
  const after = body.slice(match[0].length);
  if (/^[ \t]*\n[ \t]*\S/u.test(after) && ATTACHED.test(after.trimStart()))
    return null;
  return blockText(match[0]);
};

const pyFileDoc = (text: string): string | null => {
  const body = text.replace(/^(?:\s*(?:#[^\n]*)?\n)*/u, "");
  return orNull(pyQuoted.exec(body)?.[2] ?? "");
};

const goFileDoc = (text: string): string | null => {
  const lines = text.split("\n");
  const index = lines.findIndex((line) => /^package\s/u.test(line));
  if (index < 0) return null;
  const block = linesAbove(lines, index, /^\/\//u).filter(
    (line) => !/^\/\/(?:go:|\s*\+build)/u.test(line),
  );
  return prefixed(block, /^\/\/ ?/u);
};

const rustFileDoc = (text: string): string | null => {
  const lines = text.trimStart().split("\n");
  const block: string[] = [];
  for (const line of lines) {
    if (!line.trim().startsWith("//!")) break;
    block.push(line.trim());
  }
  return prefixed(block, /^\/\/! ?/u);
};

const C_GUARD = /^#\s*(?:ifndef\s+\w+|define\s+\w+|pragma\s+once)$/u;
const C_LEGAL = /copyright|licen[cs]e|spdx/iu;
/** The licence tag line of kernel style: a comment of its own, apart from the // lines below it. */
const C_SPDX_TAG = /^\/\/\s*SPDX-License-Identifier:/u;
const C_WORD = /\p{L}/u;
/** A line that may directly follow a file comment: blank, a comment, or a directive other than #define. */
const C_APART = /^(?:$|\/\/|\/\*|#(?!\s*define\b))/u;

/** Index of the first line from `from` on that is neither blank nor an include guard line, or -1. */
const cLeadingLine = (lines: readonly string[], from: number): number => {
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line !== "" && !C_GUARD.test(line)) return i;
  }
  return -1;
};

/** Index of the last line of the comment that opens trimmed line `start`, or -1 when code is on its lines. */
const cCommentEnd = (lines: readonly string[], start: number): number => {
  const first = lines[start] ?? "";
  if (first.startsWith("//")) {
    if (C_SPDX_TAG.test(first)) return start;
    let end = start;
    while ((lines[end + 1] ?? "").startsWith("//")) end += 1;
    return end;
  }
  if (!first.startsWith("/*")) return -1;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const close = line.indexOf("*/", i === start ? 2 : 0);
    if (close >= 0) return close + 2 === line.length ? i : -1;
  }
  return -1;
};

/** The first leading comment of a C file that is no licence notice; null when code comes first or right after it. */
const cFileDoc = (text: string): string | null => {
  const lines = text.split("\n").map((line) => line.trim());
  let at = cLeadingLine(lines, 0);
  while (at >= 0) {
    const end = cCommentEnd(lines, at);
    if (end < 0) return null;
    const comment = lines.slice(at, end + 1);
    const doc = (comment[0] ?? "").startsWith("//")
      ? prefixed(comment, /^\/{2,}!? ?/u)
      : blockText(comment.join("\n"));
    if (doc !== null && C_WORD.test(doc) && !C_LEGAL.test(doc)) {
      const next = lines[end + 1] ?? "";
      return C_APART.test(next) || C_GUARD.test(next) ? doc : null;
    }
    at = cLeadingLine(lines, end + 1);
  }
  return null;
};

/** The leading doc comment of a source file, markers stripped and whitespace collapsed. */
export const fileDoc = (
  language: InventionLanguage | null,
  text: string,
): string | null => {
  if (language === "typescript") return tsFileDoc(text);
  if (language === "python") return pyFileDoc(text);
  if (language === "go") return goFileDoc(text);
  if (language === "rust") return rustFileDoc(text);
  if (language === "c") return cFileDoc(text);
  return null;
};
