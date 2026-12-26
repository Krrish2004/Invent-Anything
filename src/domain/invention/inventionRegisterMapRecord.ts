import {
  readMember,
  readStruct,
  type StructDraft,
} from "./inventionRegisterMapLayout.js";
import type {
  MapField,
  MapRegister,
  MapValue,
} from "./inventionRegisterMap.js";
import {
  declareOnce,
  integerOf,
  nameProblem,
  numberOf,
  quoted,
  type MapLine,
} from "./inventionRegisterMapWords.js";

/** A register whose fields are still being filled while the lines are read. */
interface OpenRegister extends MapRegister {
  readonly fields: MapField[];
}

/**
 * The map while its lines are read. `declared` maps each declared name, as an error shows it, to
 * the line that declared it first, and is shared with the struct draft, so a name is refused once
 * across every record kind.
 */
export interface MapDraft {
  readonly declared: Map<string, number>;
  readonly registers: OpenRegister[];
  readonly regIndex: Map<string, OpenRegister>;
  readonly values: MapValue[];
  readonly structDraft: StructDraft;
}

/** An empty draft to read a map into; its `declared` map is shared with the struct draft. */
export const emptyMapDraft = (): MapDraft => {
  const declared = new Map<string, number>();
  return {
    declared,
    registers: [],
    regIndex: new Map(),
    values: [],
    structDraft: { declared, structs: new Map() },
  };
};

const USAGE: Readonly<Record<string, string>> = {
  device: "device <name>",
  prefix: "prefix <PREFIX>",
  reg: "reg <NAME> <offset> <width> <access> @ <source>",
  field: "field <REG> <NAME> <lsb> <msb> @ <source>",
  value: "value <GROUP> <NAME> <number> @ <source>",
  struct: "struct <name> <size> @ <source>",
  member: "member <struct> <name> <offset> <type> @ <source>",
};

/** The words that follow the kind of the five records that carry a source. */
const ARITY: Readonly<Record<string, number>> = {
  reg: 4,
  field: 4,
  value: 3,
  struct: 2,
  member: 4,
};

const WIDTHS: Readonly<Record<string, 8 | 16 | 32 | 64>> = {
  "8": 8,
  "16": 16,
  "32": 32,
  "64": 64,
};

const ACCESS: Readonly<Record<string, "ro" | "wo" | "rw">> = {
  ro: "ro",
  wo: "wo",
  rw: "rw",
};

/** Why a record of `kind` with too few or too many words is refused; `content` is the whole line. */
export const shapeProblem = (kind: string, content: string): string =>
  `expected "${USAGE[kind] ?? kind}" but the line is ${quoted(content)}`;

const sourceProblem = (source: string): string | undefined => {
  if (source === "") return "the record has no source: end it with @ <source>";
  if (source.length > 200) return "the source is longer than 200 characters";
  if (source.includes("/*") || source.includes("*/"))
    return "the source holds a C comment marker";
  return undefined;
};

const readRegister = (
  draft: MapDraft,
  { words, source, line }: MapLine,
): string | undefined => {
  const [name = "", offsetWord = "", widthWord = "", accessWord = ""] = words;
  const bad =
    nameProblem("upper", "register name", name, 64) ??
    declareOnce(draft.declared, `register ${name}`, line);
  if (bad !== undefined) return bad;
  const offset = integerOf(offsetWord, "offset");
  if (!offset.ok) return offset.error;
  const width = Object.hasOwn(WIDTHS, widthWord)
    ? WIDTHS[widthWord]
    : undefined;
  if (width === undefined)
    return `register width ${quoted(widthWord)} must be 8, 16, 32 or 64`;
  const access = Object.hasOwn(ACCESS, accessWord)
    ? ACCESS[accessWord]
    : undefined;
  if (access === undefined)
    return `register access ${quoted(accessWord)} must be ro, wo or rw`;
  const register: OpenRegister = {
    name,
    offset: offset.value,
    width,
    access,
    source,
    line,
    fields: [],
  };
  draft.registers.push(register);
  draft.regIndex.set(name, register);
  return undefined;
};

const readField = (
  draft: MapDraft,
  { words, source, line }: MapLine,
): string | undefined => {
  const [regName = "", name = "", lsbWord = "", msbWord = ""] = words;
  const register = draft.regIndex.get(regName);
  if (register === undefined)
    return `no earlier line declares the register ${quoted(regName)}`;
  const bad =
    nameProblem("upper", "field name", name, 64) ??
    declareOnce(draft.declared, `field ${name} of ${regName}`, line);
  if (bad !== undefined) return bad;
  const lsb = integerOf(lsbWord, "lsb");
  if (!lsb.ok) return lsb.error;
  const msb = integerOf(msbWord, "msb");
  if (!msb.ok) return msb.error;
  if (lsb.value > msb.value)
    return `field ${name} has lsb ${lsb.value} above msb ${msb.value}`;
  if (msb.value >= register.width)
    return `field ${name} has bit ${msb.value} outside the ${register.width}-bit register ${regName}`;
  register.fields.push({ name, lsb: lsb.value, msb: msb.value, source, line });
  return undefined;
};

const readValue = (
  draft: MapDraft,
  { words, source, line }: MapLine,
): string | undefined => {
  const [group = "", name = "", valueWord = ""] = words;
  const bad =
    nameProblem("upper", "value group", group, 64) ??
    nameProblem("upper", "value name", name, 64) ??
    declareOnce(draft.declared, `value ${group} ${name}`, line);
  if (bad !== undefined) return bad;
  const value = numberOf(valueWord, "value");
  if (!value.ok) return value.error;
  draft.values.push({ group, name, value: value.value, source, line });
  return undefined;
};

/**
 * Reads one record that carries a source (`reg`, `field`, `value`, `struct` or `member`) into the
 * draft; the answer is why it is refused, without the file name and line the caller adds. The
 * words between the kind and the `@` must be exactly the record's arity, and the source must be
 * there, 1 to 200 characters, with no C comment marker.
 */
export const readSourced = (
  draft: MapDraft,
  kind: string,
  content: string,
  line: number,
): string | undefined => {
  const at = content.indexOf("@");
  const head = at < 0 ? content : content.slice(0, at);
  const fields = head.trim().split(/\s+/u);
  if (fields.length - 1 !== ARITY[kind]) return shapeProblem(kind, content);
  const source = (at < 0 ? "" : content.slice(at + 1)).trim();
  const bad = sourceProblem(source);
  if (bad !== undefined) return bad;
  const mapLine: MapLine = { words: fields.slice(1), source, line };
  switch (kind) {
    case "reg":
      return readRegister(draft, mapLine);
    case "field":
      return readField(draft, mapLine);
    case "value":
      return readValue(draft, mapLine);
    case "struct":
      return readStruct(draft.structDraft, mapLine);
    default:
      return readMember(draft.structDraft, mapLine);
  }
};
