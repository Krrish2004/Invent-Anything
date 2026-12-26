import type {
  CHeaderEnum,
  CHeaderEnumerator,
  CHeaderField,
  CHeaderMacro,
  CHeaderStruct,
  CHeaderTypedef,
} from "./inventionCHeader.js";

/** A typedef text longer than this is written with its name last, so that no pattern reads a long text. */
const MAX_SHAPED = 2048;
/** A plain hex literal, and its digits. */
const HEX = /^0[xX]([0-9a-fA-F]+)$/u;
/** The parenthesis and the star of a pointer to a function, where its name stood. */
const POINTER = /\(\s*\*\s*(?=[)[])/u;
/** A type, and the array brackets that end it. */
const ARRAY = /^(.*?) ((?:\[[^\]]*\]\s*)+)$/u;

/** The words of a header comment, kept from ending the C comment they are put in. */
const inComment = (words: string): string => words.replaceAll("*/", "* /");

/**
 * A `#define` as C, a function-like one with its parameters. A trailing comment holds `= <value>`
 * in decimal when the extractor computed a value and the text is not that number already, then the
 * header's own comment.
 */
export const renderMacro = (macro: CHeaderMacro): string => {
  const { name, params, text, value, comment } = macro;
  const head = params === undefined ? name : `${name}(${params.join(", ")})`;
  const computed = value?.toString();
  const notes = [
    ...(computed === undefined || computed === text ? [] : [`= ${computed}`]),
    ...(comment === undefined ? [] : [inComment(comment)]),
  ];
  const note = notes.length > 0 ? ` /* ${notes.join("; ")} */` : "";
  return `#define ${head}${text === "" ? "" : ` ${text}`}${note}`;
};

/** A value that was counted on from an initializer, in the notation of that initializer: hex with as many digits, else decimal. */
const counted = (value: bigint, digits: string | undefined): string => {
  if (digits === undefined || value < 0n) return value.toString();
  const hex = value.toString(16).padStart(digits.length, "0");
  return `0x${/[A-F]/u.test(digits) ? hex.toUpperCase() : hex}`;
};

/**
 * One enumerator with its value. An initializer stays as written, with the computed value in a
 * comment unless it is a plain number; without one the value is the counted one, and it is left
 * out only when the extractor could not compute it.
 */
const enumerator = (
  one: CHeaderEnumerator,
  digits: string | undefined,
): string => {
  const { name, text, value } = one;
  if (text === undefined)
    return value === undefined ? name : `${name} = ${counted(value, digits)}`;
  if (value === undefined || HEX.test(text) || text === value.toString())
    return `${name} = ${text}`;
  return `${name} = ${text} /* = ${value.toString()} */`;
};

/** The enumerators of an enum as C; with `only`, the ones it names. The hex digits are those of the last initializer before each one, shown or not. */
const enumerators = (
  all: readonly CHeaderEnumerator[],
  only: ReadonlySet<string> | undefined,
): string[] => {
  const parts: string[] = [];
  let digits: string | undefined;
  for (const one of all) {
    if (one.text !== undefined) digits = HEX.exec(one.text)?.[1];
    if (only === undefined || only.has(one.name))
      parts.push(enumerator(one, digits));
  }
  return parts;
};

/** A body between its braces. */
const braces = (parts: readonly string[], joint: string): string =>
  parts.length === 0 ? "{ }" : `{ ${parts.join(joint)} }`;

/** A type definition under its name: the tag after the keyword, or a typedef around the body when the header names it only by a typedef. */
const named = (
  keyword: string,
  type: { readonly name: string | null; readonly aliased?: true },
  body: string,
): string => {
  if (type.name === null) return `${keyword} ${body};`;
  return type.aliased === true
    ? `typedef ${keyword} ${body} ${type.name};`
    : `${keyword} ${type.name} ${body};`;
};

/**
 * An enum on one line, every enumerator with its value. With `only`, the enumerators it names,
 * with the values they have in the whole enum, and a comment that counts them.
 */
export const renderEnum = (
  enumeration: CHeaderEnum,
  only?: ReadonlySet<string>,
): string => {
  const parts = enumerators(enumeration.enumerators, only);
  const text = named("enum", enumeration, braces(parts, ", "));
  if (only === undefined) return text;
  const total = enumeration.enumerators.length;
  return `${text} /* ${parts.length} of ${total} enumerators */`;
};

/** One member as C: its type, name, array brackets and bit-field width as written. A member without a name is its type alone. */
const member = (field: CHeaderField): string => {
  const { type, name, array = "", bits } = field;
  const width = bits === undefined ? "" : ` : ${bits}`;
  if (name === "") return `${type}${width};`;
  return `${type}${type.endsWith("*") ? "" : " "}${name}${array}${width};`;
};

/** A struct or a union on one line: the members in order, and the attributes after the closing brace. */
export const renderStruct = (struct: CHeaderStruct): string => {
  const { kind, fields, attributes } = struct;
  const body = braces(fields.map(member), " ");
  return named(
    kind,
    struct,
    attributes === undefined ? body : `${body} ${attributes}`,
  );
};

/** A typedef with its name where C wants it: after the star of a pointer to a function, before the brackets of an array, else last. */
export const renderTypedef = (typedef: CHeaderTypedef): string => {
  const { name, text } = typedef;
  const last = `typedef ${text}${text.endsWith("*") ? "" : " "}${name};`;
  if (text.length > MAX_SHAPED) return last;
  if (POINTER.test(text))
    return `typedef ${text.replace(POINTER, () => `(*${name}`)};`;
  const array = ARRAY.exec(text);
  if (array === null) return last;
  return `typedef ${array[1] ?? ""} ${name}${array[2] ?? ""};`;
};
