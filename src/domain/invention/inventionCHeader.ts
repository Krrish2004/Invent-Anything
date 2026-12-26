import {
  readEnumerators,
  readMacros,
  startConstants,
  type CConstants,
  type CHeaderEnumerator,
  type CHeaderMacro,
} from "./inventionCHeaderConstants.js";
import {
  declaratorsOf,
  functionHead,
  functionTypedef,
  type CDeclarator,
} from "./inventionCHeaderDeclarator.js";
import {
  splitAttributes,
  statementsOf,
  typeHead,
  type CStatement,
  type CTypeHead,
} from "./inventionCHeaderScan.js";
import {
  collapse,
  readCHeaderText,
  type CHeaderText,
} from "./inventionCHeaderText.js";

export type { CHeaderEnumerator, CHeaderMacro };

/** An enum with a body. `aliased` is set when it has no tag and its name is a typedef name. */
export interface CHeaderEnum {
  /** The tag, else the typedef name, else null. */
  readonly name: string | null;
  readonly aliased?: true;
  /** The 1-based line where its declaration starts in the original text. */
  readonly line: number;
  readonly enumerators: readonly CHeaderEnumerator[];
}

/** One member of a struct or a union. A declaration that cannot be split is kept whole in `type`, with an empty name. */
export interface CHeaderField extends CDeclarator {
  /** The comment that starts on the line of the member, after its semicolon. */
  readonly comment?: string;
}

/** A struct or a union with a body. `aliased` is set when it has no tag and its name is a typedef name. */
export interface CHeaderStruct {
  readonly kind: "struct" | "union";
  /** The tag, else the typedef name, else null. */
  readonly name: string | null;
  readonly aliased?: true;
  /** The 1-based line where its declaration starts in the original text. */
  readonly line: number;
  /** The members in declaration order. */
  readonly fields: readonly CHeaderField[];
  /** The `__attribute__((...))` and `__packed` marks before the body or after it, collapsed. */
  readonly attributes?: string;
}

/** A typedef without a body of its own. */
export interface CHeaderTypedef {
  readonly name: string;
  readonly line: number;
  /** The declaration without the word typedef and without the name. */
  readonly text: string;
}

/** What a C header declares; every list is in source order. */
export interface CHeaderFacts {
  readonly macros: readonly CHeaderMacro[];
  readonly enums: readonly CHeaderEnum[];
  readonly structs: readonly CHeaderStruct[];
  readonly typedefs: readonly CHeaderTypedef[];
  /** The head of each function prototype or definition, up to the parenthesis that closes its parameters. */
  readonly functions: readonly string[];
}

/** Definitions nested deeper than this are kept as text. */
const MAX_DEPTH = 32;

/** What one extraction has read so far. */
interface Reader {
  readonly source: CHeaderText;
  readonly constants: CConstants;
  readonly enums: CHeaderEnum[];
  readonly structs: CHeaderStruct[];
  readonly typedefs: CHeaderTypedef[];
  readonly functions: string[];
}

interface Defined {
  /** How a declarator names the type: `struct tag`, the typedef name, or the whole source of a type without a name, with the attributes after its body. */
  readonly type: string;
  /** The declarators between the body and the semicolon, collapsed, without attributes. */
  readonly declarators: string;
}

/** A first declarator that is a bare name: a typedef gives it to a type without a tag. */
const ALIAS = /^([A-Za-z_]\w*)\s*(?:,|$)/u;

/** Reads the type definition a statement holds: an enum, or a struct or union with its members. */
const readDefinition = (
  reader: Reader,
  statement: CStatement,
  head: CTypeHead,
  depth: number,
): Defined => {
  const { constants } = reader;
  const { code, lineOf } = reader.source;
  const { kind, tag } = head;
  const { start, open, close, end } = statement;
  const tail = splitAttributes(code.slice(close + 1, end));
  const declarators = collapse(tail.rest);
  const alias = head.typedef ? ALIAS.exec(declarators)?.[1] : undefined;
  const name = tag ?? alias ?? null;
  const mark: { aliased?: true } =
    tag === null && name !== null ? { aliased: true } : {};
  const line = lineOf(start);
  if (kind === "enum") {
    readMacros(constants, line);
    const enumerators = readEnumerators(constants, code, open + 1, close);
    reader.enums.push({ name, line, enumerators, ...mark });
  } else {
    const fields = readFields(reader, statement, depth + 1);
    const attributes = collapse(`${head.attributes} ${tail.attributes}`);
    const defined: CHeaderStruct = {
      kind,
      name,
      line,
      fields,
      ...mark,
      ...(attributes !== "" && { attributes }),
    };
    if (name !== null || depth === 0) reader.structs.push(defined);
  }
  if (tag !== null) return { type: `${kind} ${tag}`, declarators };
  const written = code.slice(start + head.at, close + 1);
  const source = collapse(`${written} ${tail.attributes}`);
  return { type: alias ?? source, declarators };
};

/** The members one statement of a body declares. One that cannot be split is kept whole, as a type without a name. */
const memberFields = (
  reader: Reader,
  statement: CStatement,
  depth: number,
): CHeaderField[] => {
  const { code } = reader.source;
  const { start, open, close, end } = statement;
  /** A statement takes the brace at its end only when its own body ends it: the last member of a body may end at the brace of its parent. */
  const stop = open >= 0 && close === end ? end + 1 : end;
  const text = collapse(code.slice(start, stop));
  const whole = [{ type: text, name: "" }];
  if (open < 0) return declaratorsOf(null, text) ?? whole;
  const head = typeHead(code.slice(start, open));
  if (head === undefined || depth > MAX_DEPTH) return whole;
  const { type, declarators } = readDefinition(reader, statement, head, depth);
  if (declarators !== "") return declaratorsOf(type, declarators) ?? whole;
  return head.tag !== null || head.kind === "enum" ? [] : [{ type, name: "" }];
};

/** The members of the body of a struct or a union, each with the comment that follows its semicolon. A last member without one ends at the brace of the body, and the comment after that brace is not its own. */
const readFields = (
  reader: Reader,
  body: CStatement,
  depth: number,
): CHeaderField[] => {
  const { code, comments } = reader.source;
  const statements = statementsOf(code, body.open + 1, body.close);
  return statements.flatMap((statement) => {
    const ended = statement.end < body.close;
    const comment = ended ? comments.get(statement.end + 1) : undefined;
    const members = memberFields(reader, statement, depth);
    if (comment === undefined) return members;
    return members.map((member) => ({ ...member, comment }));
  });
};

/** Adds a typedef for each declarator, but not for the name `skipped`, which the type itself carries. */
const addTypedefs = (
  reader: Reader,
  line: number,
  declared: readonly CDeclarator[],
  skipped: string | null,
): void => {
  for (const { name, type, array } of declared) {
    const text = array === undefined ? type : `${type} ${array}`;
    if (name !== "" && name !== skipped)
      reader.typedefs.push({ name, line, text });
  }
};

/** Reads a typedef without a body from the text after the word typedef. Attributes are taken out before the name is looked for, since one after the name would hide it; they end the text. */
const readTypedef = (reader: Reader, rest: string, line: number): void => {
  const { rest: plain, attributes } = splitAttributes(rest);
  const bare = collapse(plain);
  const marked = (type: string): string => collapse(`${type} ${attributes}`);
  const declared = declaratorsOf(null, bare)?.map((one) => ({
    ...one,
    type: marked(one.type),
  }));
  const pointer = declared === undefined ? functionTypedef(bare) : undefined;
  addTypedefs(reader, line, declared ?? [], null);
  if (pointer === undefined) return;
  const text = marked(pointer.text);
  reader.typedefs.push({ name: pointer.name, line, text });
};

const TYPEDEF = /^(?:__extension__\s+)?typedef\b/u;

/** Reads one statement of the file: a type definition, a typedef or a function. Any other statement declares nothing that is kept. */
const readStatement = (reader: Reader, statement: CStatement): void => {
  const { code, lineOf } = reader.source;
  const { start, open, end } = statement;
  const head = code.slice(start, open < 0 ? end : open);
  const type = open < 0 ? undefined : typeHead(head);
  const typedef = TYPEDEF.exec(head);
  if (type !== undefined) {
    const defined = readDefinition(reader, statement, type, 0);
    const names = type.typedef
      ? declaratorsOf(defined.type, defined.declarators)
      : undefined;
    const skipped = type.tag === null ? defined.type : null;
    addTypedefs(reader, lineOf(start), names ?? [], skipped);
  } else if (typedef !== null) {
    const rest = collapse(head.slice(typedef[0].length));
    if (open < 0) readTypedef(reader, rest, lineOf(start));
  } else {
    const found = functionHead(head);
    if (found !== undefined) reader.functions.push(found);
  }
};

/**
 * What a C header declares: the `#define` values, the enum values, the struct and union layouts,
 * the typedefs and the function heads, read from its text and never guessed. Conditionals are not
 * evaluated, so every branch is read. A cut-off file or unbalanced braces end the scan and keep
 * what was read; it never throws. The caller bounds the size of the text, and turns the bigint
 * values into text before any JSON output.
 */
export const extractCHeader = (text: string): CHeaderFacts => {
  const source = readCHeaderText(text);
  const constants = startConstants(source.defines);
  const reader: Reader = {
    source,
    constants,
    enums: [],
    structs: [],
    typedefs: [],
    functions: [],
  };
  for (const statement of statementsOf(source.code, 0, source.code.length))
    readStatement(reader, statement);
  readMacros(constants, Number.POSITIVE_INFINITY);
  const { enums, structs, typedefs, functions } = reader;
  return { macros: constants.macros, enums, structs, typedefs, functions };
};
