import {
  closeOf,
  splitAttributes,
  splitCommas,
} from "./inventionCHeaderScan.js";
import { collapse } from "./inventionCHeaderText.js";

/** Longest declaration that is split. A longer one is left whole, which bounds the work of every pattern below. */
const MAX_DECLARATION = 2048;

/** One declarator of a declaration, with the type it declares. */
export interface CDeclarator {
  /** The type, collapsed, with its keyword, qualifiers and pointer stars, as in `struct node *`. */
  readonly type: string;
  /** The declared name; empty when the declaration names nothing. */
  readonly name: string;
  /** The array brackets as written, as in `[4][4]`. */
  readonly array?: string;
  /** The width of a bit-field as written. */
  readonly bits?: string;
}

/** A declarator at the end of its text: what stands before the name, the name, array brackets and a bit-field width. */
const DECLARATOR =
  /^(.*?)\s*\b([A-Za-z_]\w*)\s*((?:\[[^\]]*\]\s*)*)(?::\s*(.+))?$/u;
/** A word that is part of a type, so not the name of a bit-field. */
const TYPE_WORD = /^(?:char|short|int|long|signed|unsigned|_Bool|bool)$/u;
/** The keyword of a declaration that only names a tag, as in `struct node;`. */
const TAG_ONLY = /^(?:struct|union|enum)$/u;

const declarator = (type: string, found: RegExpExecArray): CDeclarator => {
  const array = collapse(found[3] ?? "");
  const bits = found[4];
  return {
    type,
    name: found[2] ?? "",
    ...(array !== "" && { array }),
    ...(bits !== undefined && { bits }),
  };
};

/** One declarator per part. `skip` characters of the first part belong to the type; the rest before a name may only be stars. */
const spread = (
  type: string,
  found: readonly (RegExpExecArray | null)[],
  skip: number,
): CDeclarator[] | undefined => {
  const declarators: CDeclarator[] = [];
  for (const [index, one] of found.entries()) {
    if (one === null) return undefined;
    const stars = collapse((one[1] ?? "").slice(index === 0 ? skip : 0));
    if (/[^\s*]/u.test(stars)) return undefined;
    const full = stars === "" ? type : `${type} ${stars}`;
    declarators.push(declarator(full, one));
  }
  return declarators;
};

/**
 * The declarators of `text`, each with its type. With a `base` the text holds declarators only, as
 * in `*p, q[2]`, and the base is their type. With null the text is a whole declaration, as in
 * `__le32 x, y, z` or `struct node *next`, and the type is what stands before its first name.
 *
 * Undefined when the text cannot be split: a function pointer, a lone word, or a text that is too
 * long. Empty for a declaration that only names a tag. A bit-field without a name keeps its width,
 * with an empty name.
 */
export const declaratorsOf = (
  base: string | null,
  text: string,
): CDeclarator[] | undefined => {
  if (text.length > MAX_DECLARATION) return undefined;
  const parts = splitCommas(text, 0, text.length).map(collapse);
  const found = parts.map((part) => DECLARATOR.exec(part));
  const [first] = found;
  if (first === null || first === undefined) return undefined;
  if (base !== null) return spread(base, found, 0);
  const [, lead = "", word = "", , bits] = first;
  const own = lead.replace(/[\s*]+$/u, "");
  if (bits !== undefined && (own === "" || TYPE_WORD.test(word))) {
    const type = collapse(`${lead} ${word}`);
    return found.length === 1 ? [{ type, name: "", bits }] : undefined;
  }
  if (TAG_ONLY.test(own)) return [];
  return own === "" ? undefined : spread(own, found, own.length);
};

/** Words of a function head that are not its return type. */
const STORAGE =
  /\b(?:static|extern|inline|__inline__|__inline|__extension__)\b/gu;

/**
 * The head of a function prototype or definition, collapsed, up to the parenthesis that closes its
 * parameters. Attributes are left out. Undefined for any other declaration: a variable, a pointer
 * to a function, a call without a return type before it.
 */
export const functionHead = (head: string): string | undefined => {
  const text = collapse(splitAttributes(head).rest);
  const open = text.indexOf("(");
  if (open < 0 || text.length > MAX_DECLARATION) return undefined;
  const close = closeOf(text, open, text.length);
  const before = /^(.*?)\s*\b\w+\s*$/u.exec(text.slice(0, open));
  const type = (before?.[1] ?? "").replace(STORAGE, "").trim();
  if (close < 0 || type === "" || type.includes("=")) return undefined;
  if (/^\(\s*\*/u.test(text.slice(open, open + 3))) return undefined;
  return text.slice(0, close + 1);
};

/**
 * The name and the text of a typedef that declares a function or a pointer to one, from the text
 * after the word typedef: `int (*binop)(int, int)` gives binop and `int (*)(int, int)`.
 */
export const functionTypedef = (
  rest: string,
): { name: string; text: string } | undefined => {
  if (rest.length > MAX_DECLARATION) return undefined;
  const found =
    /\(\s*\*\s*(\w+)\s*[)[]/u.exec(rest) ?? /\b(\w+)\s*\(/u.exec(rest);
  const name = found?.[1];
  if (found === null || name === undefined) return undefined;
  const at = found.index + found[0].indexOf(name);
  const text = collapse(rest.slice(0, at) + rest.slice(at + name.length));
  return { name, text };
};
