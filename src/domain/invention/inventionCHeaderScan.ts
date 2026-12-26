import { collapse, literalEnd } from "./inventionCHeaderText.js";

/**
 * Offset of the bracket that closes the one at `open`, or -1 when none does before `limit`.
 * Round, square and curly brackets count alike; string and character literals are skipped.
 */
export const closeOf = (code: string, open: number, limit: number): number => {
  let depth = 0;
  let index = open;
  while (index < limit) {
    const c = code.charAt(index);
    if (c === '"' || c === "'") {
      index = literalEnd(code, index);
    } else {
      if ("([{".includes(c)) depth += 1;
      else if (")]}".includes(c) && --depth === 0) return index;
      index += 1;
    }
  }
  return -1;
};

/** Offset just past the literal or the bracketed group that starts at `index`; `limit` when the group never closes. */
const skip = (code: string, index: number, limit: number): number => {
  const c = code.charAt(index);
  if (c === '"' || c === "'") return literalEnd(code, index);
  const close = closeOf(code, index, limit);
  return close < 0 ? limit : close + 1;
};

/** The parts of a range of code between its commas; a comma inside brackets or a literal does not split. */
export const splitCommas = (
  code: string,
  from: number,
  limit: number,
): string[] => {
  const parts: string[] = [];
  let start = from;
  let index = from;
  while (index < limit) {
    const c = code.charAt(index);
    if ("\"'([{".includes(c)) {
      index = skip(code, index, limit);
    } else {
      if (c === ",") {
        parts.push(code.slice(start, index));
        start = index + 1;
      }
      index += 1;
    }
  }
  parts.push(code.slice(start, limit));
  return parts;
};

/** A declaration without its `__attribute__((...))` and `__packed` marks, and those marks collapsed. */
export const splitAttributes = (
  text: string,
): { rest: string; attributes: string } => {
  const pattern = /\b__attribute__\s*\(|\b__packed\b/gu;
  const kept: string[] = [];
  const marks: string[] = [];
  let from = 0;
  let found = pattern.exec(text);
  while (found !== null) {
    const last = pattern.lastIndex - 1;
    const close = text[last] === "(" ? closeOf(text, last, text.length) : last;
    const end = close < 0 ? text.length : close + 1;
    kept.push(text.slice(from, found.index));
    marks.push(text.slice(found.index, end));
    from = end;
    pattern.lastIndex = end;
    found = pattern.exec(text);
  }
  kept.push(text.slice(from));
  return { rest: kept.join(" "), attributes: collapse(marks.join(" ")) };
};

/** What stands before the `{` of a struct, union or enum definition. */
export interface CTypeHead {
  readonly kind: "struct" | "union" | "enum";
  readonly tag: string | null;
  readonly typedef: boolean;
  /** Offset of the keyword in the head. */
  readonly at: number;
  /** The attributes written before the body, collapsed. */
  readonly attributes: string;
}

const TYPE_HEAD =
  /^\s*((?:(?:__extension__|typedef|static|extern|const|volatile)\s+)*)(struct|union|enum)\b/u;

const isKind = (word: string | undefined): word is CTypeHead["kind"] =>
  word === "struct" || word === "union" || word === "enum";

/** The head of a type definition, or undefined for any other text, such as the head of a function that returns a struct. */
export const typeHead = (head: string): CTypeHead | undefined => {
  const found = TYPE_HEAD.exec(head);
  const kind = found?.[2];
  if (found === null || !isKind(kind)) return undefined;
  const { rest, attributes } = splitAttributes(head.slice(found[0].length));
  const tag = rest.trim();
  if (!/^\w*$/u.test(tag)) return undefined;
  return {
    kind,
    tag: tag === "" ? null : tag,
    typedef: (found[1] ?? "").includes("typedef"),
    at: found[0].length - kind.length,
    attributes,
  };
};

/** One declaration or definition in a range of code. */
export interface CStatement {
  /** Offset of its first character that is not white space. */
  readonly start: number;
  /** Offset of the `{` of its body, or -1 without one. */
  readonly open: number;
  /** Offset of the `}` of its body: -1 without one, the end of the range when the body never closes. */
  readonly close: number;
  /** Offset where it ends: its `;`, the `}` of a function body, or the end of the range when it is cut off. */
  readonly end: number;
}

interface Pending {
  readonly start: number;
  readonly open: number;
  readonly close: number;
  /** True once an `=` was seen: a body is then an initializer. */
  readonly assigned: boolean;
}

const pendingAt = (start: number): Pending => ({
  start,
  open: -1,
  close: -1,
  assigned: false,
});

/** A linkage block, `extern "C" {`: its declarations are read as if it were not there. */
const LINKAGE = /^\s*extern\s*"[^"\n]*"\s*$/u;

/** Adds the pending statement, which ends at `end`, unless it is blank. */
const settle = (
  found: CStatement[],
  code: string,
  pending: Pending,
  end: number,
): void => {
  let start = pending.start;
  while (start < end && /\s/u.test(code.charAt(start))) start += 1;
  const { open, close } = pending;
  if (start < end) found.push({ start, open, close, end });
};

/**
 * The statements of a range of code, in order. A statement ends at its `;`. A body `{ ... }` is
 * skipped whole; after the body of a type definition or an initializer the statement goes on to its
 * `;`, and any other body, that of a function, ends it. A range that is cut off, with a body or a
 * parenthesis that never closes, gives what was read as its last statement.
 */
export const statementsOf = (
  code: string,
  from: number,
  limit: number,
): CStatement[] => {
  const found: CStatement[] = [];
  let pending = pendingAt(from);
  let index = from;
  while (index < limit) {
    const c = code.charAt(index);
    const head =
      c === "{" && pending.open < 0 ? code.slice(pending.start, index) : null;
    if (head !== null && !LINKAGE.test(head)) {
      const close = closeOf(code, index, limit);
      pending = { ...pending, open: index, close: close < 0 ? limit : close };
      index = pending.close + 1;
      if (close < 0 || (!pending.assigned && typeHead(head) === undefined)) {
        settle(found, code, pending, pending.close);
        pending = pendingAt(index);
      }
    } else if (c === "{" ? head === null : "\"'([".includes(c)) {
      index = skip(code, index, limit);
    } else {
      if (c === ";") settle(found, code, pending, index);
      if (c === ";" || c === "{" || c === "}") pending = pendingAt(index + 1);
      else if (c === "=") pending = { ...pending, assigned: true };
      index += 1;
    }
  }
  settle(found, code, pending, limit);
  return found;
};
