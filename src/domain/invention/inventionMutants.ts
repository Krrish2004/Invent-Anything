import { clip, diffEdit, type Edit } from "./inventionMutantEdit.js";
import {
  hardwareLineSkipper,
  isAssemblyFile,
} from "./inventionMutantHardware.js";
import { MASK, maskLine, type Mode } from "./inventionMutantMask.js";

/** One single-edit variant of a source file. */
export interface InventionMutant {
  readonly line: number;
  /** 1-based column on the line where the edit starts. */
  readonly column: number;
  readonly operator: string;
  /** The text the edit replaces, and the text it puts there (each cut to 200 characters). */
  readonly original: string;
  readonly replacement: string;
  readonly text: string;
}

const OPERATORS: readonly (readonly [RegExp, string, string])[] = [
  [/===/u, "===", "!=="],
  [/!==/u, "!==", "==="],
  [/(?<![=!<>])==(?!=)/u, "==", "!="],
  [/(?<!!)!=(?!=)/u, "!=", "=="],
  [/<=/u, "<=", ">"],
  [/(?<!=)>=/u, ">=", "<"],
  [/ < /u, " < ", " >= "],
  [/ > /u, " > ", " <= "],
  [/&&/u, "&&", "||"],
  [/\|\|/u, "||", "&&"],
  [/ and /u, " and ", " or "],
  [/ or /u, " or ", " and "],
  [/\btrue\b/u, "true", "false"],
  [/\bfalse\b/u, "false", "true"],
  [/\bTrue\b/u, "True", "False"],
  [/\bFalse\b/u, "False", "True"],
  [/(?<![\w.])\d+(?![\w.])/u, "n", "n + 1"],
];

const isSkipped = (line: string): boolean =>
  /^\s*(?:$|\/\/|#|\*|\/\*|import\b|use\b|from\s+\S+\s+import\b)/u.test(line);

const TS_FILE = /\.(?:[cm]?ts|tsx)$/u;
/** `name?: type;` with no `=`: an interface or type-literal member (object properties end in `,`). */
const TYPE_MEMBER = /^\s*(?:readonly\s+)?[A-Za-z_$][\w$]*\??:\s*[^=]*;\s*$/u;
const TYPE_ALIAS = /^\s*(?:export\s+)?(?:declare\s+)?(?:type|interface)\s/u;

/** A TypeScript line that only states a type: erased at run time, so no test can kill its mutants. */
const isTypeOnly = (line: string, file: string | undefined): boolean =>
  file !== undefined &&
  TS_FILE.test(file) &&
  (TYPE_MEMBER.test(line) || TYPE_ALIAS.test(line));

const operatorEdits = (line: string, masked: string): Edit[] =>
  OPERATORS.flatMap(([pattern, from, to]) =>
    [...masked.matchAll(new RegExp(pattern.source, "gu"))].map((found) => {
      const [matched] = found;
      const replacement = from === "n" ? `${matched} + 1` : to;
      return {
        operator: `${from === "n" ? "n" : from.trim()}->${from === "n" ? "n+1" : to.trim()}`,
        column: found.index + 1,
        original: matched,
        replacement,
        line:
          line.slice(0, found.index) +
          replacement +
          line.slice(found.index + matched.length),
      };
    }),
  );

const candidatesOf = (
  line: string,
  masked: string,
  file: string | undefined,
): Edit[] => [
  ...operatorEdits(line, masked),
  ...structural(line, masked, file).map(([operator, mutated]) =>
    diffEdit(operator, line, mutated),
  ),
];

const isC = (file: string | undefined): boolean =>
  file !== undefined && /\.[ch]$/u.test(file);
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?)$/u;
const KEYWORDS =
  /^(?:if|while|for|switch|return|throw|import|await|new|typeof)\b/u;
const balanced = (text: string): boolean =>
  ["(", "[", "{"].every(
    (open, i) =>
      text.split(open).length === text.split(")]}"[i] as string).length,
  );

const closeParen = (text: string, open: number): number => {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")" && --depth === 0) return at;
  }
  return -1;
};

const negation = (
  line: string,
  masked: string,
  tail: string,
): [string, string][] => {
  const found = /\b(if|while)(\s*)\(/u.exec(masked);
  const python = /^\s*(?:if|while)\s+\S.*:$/u.test(tail);
  const word = found?.[1] ?? /^\s*(if|while)\b/u.exec(tail)?.[1];
  if (word === undefined) return [];
  const operator = `${word}-negate`;
  if (python) {
    const start = tail.indexOf(word) + word.length;
    const cond = line.slice(start, tail.length - 1).trim();
    return [
      [
        operator,
        `${line.slice(0, start)} not (${cond})${line.slice(tail.length - 1)}`,
      ],
    ];
  }
  if (found === null) return [];
  const open = found.index + found[0].length - 1;
  const close = closeParen(masked, open);
  if (close < 0) return [];
  return [
    [
      operator,
      `${line.slice(0, open + 1)}!(${line.slice(open + 1, close)})${line.slice(close)}`,
    ],
  ];
};

const structural = (
  line: string,
  masked: string,
  file: string | undefined,
): [string, string][] => {
  const tail = masked.replaceAll(MASK, " ").trimEnd();
  const body = tail.trim();
  const indent = /^\s*/u.exec(line)?.[0] ?? "";
  const out: [string, string][] = negation(line, masked, tail);
  const call = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(.*\);$/u;
  if (call.test(body) && !KEYWORDS.test(body))
    out.push(["call->removed", `${indent};`]);
  const ret = /^return\s+(\S.*?);?$/u.exec(body);
  if (ret === null || !balanced(body)) return out;
  const python = file?.endsWith(".py") === true;
  const script = file === undefined || SCRIPT_FILE.test(file);
  if (script && body.endsWith(";") && ret[1] !== "undefined")
    out.push(["return->empty", `${indent}return undefined;`]);
  else if (isC(file) && body.endsWith(";") && ret[1] !== "0")
    out.push(["return->empty", `${indent}return 0;`]);
  else if (python && !body.endsWith(";") && ret[1] !== "None")
    out.push(["return->empty", `${indent}return None`]);
  return out;
};

const spread = <T>(items: readonly T[], max: number): T[] =>
  items.length <= max
    ? [...items]
    : Array.from(
        { length: Math.max(0, max) },
        (_, index) => items[Math.floor((index * items.length) / max)] as T,
      );

/** Deterministic single-edit mutants of `text`, at most `max`, spread evenly over all candidates; `file` (its extension) gates the return operator. */
export const generateMutants = (
  text: string,
  max: number,
  file?: string,
): InventionMutant[] => {
  if (isAssemblyFile(file)) return [];
  const rows = text.split("\n");
  const hardware = isC(file) ? hardwareLineSkipper(text) : () => false;
  let mode: Mode = "code";
  // A C preprocessor line ending in `\` continues on the next line, which is part of the directive.
  let directive = false;
  const all: InventionMutant[] = [];
  rows.forEach((row, index) => {
    const startedInCode = mode === "code";
    const continued = directive;
    directive =
      isC(file) &&
      (continued || /^\s*#/u.test(row)) &&
      row.trimEnd().endsWith("\\");
    const scanned = maskLine(row, mode);
    mode = scanned.mode;
    // Every row is fed to the skipper, even a skipped one, so a multi-line asm statement is tracked. It gets
    // code only: comments and strings masked, and nothing of a macro body, whose statement ends at its use.
    const hardwareLine = hardware(continued ? "" : scanned.masked);
    if (
      hardwareLine ||
      !startedInCode ||
      continued ||
      isSkipped(row) ||
      isTypeOnly(row, file)
    )
      return;
    for (const edit of candidatesOf(row, scanned.masked, file))
      all.push({
        line: index + 1,
        column: edit.column,
        operator: edit.operator,
        original: clip(edit.original),
        replacement: clip(edit.replacement),
        text: rows.with(index, edit.line).join("\n"),
      });
  });
  return spread(all, max);
};
