import { err, ok, type Result } from "../result.js";
import {
  registerMapLayoutProblem,
  type MapMember,
  type MapStruct,
} from "./inventionRegisterMapLayout.js";
import {
  emptyMapDraft,
  readSourced,
  shapeProblem,
  type MapDraft,
} from "./inventionRegisterMapRecord.js";
import { nameProblem, quoted } from "./inventionRegisterMapWords.js";

export type { MapMember };

/** One bit field of a register: the bits lsb to msb, both ends included. */
export interface MapField {
  readonly name: string;
  readonly lsb: number;
  readonly msb: number;
  readonly source: string;
  /** The 1-based line of the field record in the map. */
  readonly line: number;
}

/** One register: its offset in bytes, its width, its access, and its fields in file order. */
export interface MapRegister {
  readonly name: string;
  readonly offset: number;
  readonly width: 8 | 16 | 32 | 64;
  readonly access: "ro" | "wo" | "rw";
  readonly source: string;
  readonly line: number;
  readonly fields: readonly MapField[];
}

/** A constant that is no register: a command number, a feature bit, an id. */
export interface MapValue {
  readonly group: string;
  readonly name: string;
  readonly value: bigint;
  readonly source: string;
  readonly line: number;
}

/** A parsed register map; every list is in file order. */
export interface RegisterMap {
  readonly device: string;
  readonly prefix: string;
  readonly registers: readonly MapRegister[];
  readonly values: readonly MapValue[];
  readonly structs: readonly MapStruct[];
}

/** The `device` and `prefix` records and how many records have been read. */
interface HeadState {
  device: string | undefined;
  deviceLine: number;
  prefix: string | undefined;
  prefixLine: number;
  prefixSeen: boolean;
  position: number;
}

const KIND_LIST = "device, prefix, reg, field, value, struct, member";
const KINDS: ReadonlySet<string> = new Set(KIND_LIST.split(", "));

const readDevice = (
  head: HeadState,
  content: string,
  line: number,
): string | undefined => {
  const words = content.split(/\s+/u);
  if (words.length !== 2) return shapeProblem("device", content);
  const name = words[1] ?? "";
  const bad = nameProblem("lower", "device name", name, 32);
  if (bad !== undefined) return bad;
  if (head.device !== undefined)
    return `device is given twice (first on line ${head.deviceLine})`;
  head.device = name;
  head.deviceLine = line;
  return undefined;
};

const readPrefix = (
  head: HeadState,
  content: string,
  line: number,
): string | undefined => {
  const words = content.split(/\s+/u);
  if (words.length !== 2) return shapeProblem("prefix", content);
  const name = words[1] ?? "";
  const bad = nameProblem("upper", "prefix", name, 32);
  if (bad !== undefined) return bad;
  if (head.prefixSeen)
    return `prefix is given twice (first on line ${head.prefixLine})`;
  if (head.position !== 1)
    return "prefix must come right after the device record";
  head.prefix = name;
  head.prefixLine = line;
  head.prefixSeen = true;
  return undefined;
};

/**
 * Reads one trimmed, non-blank, non-comment line into the draft; the answer is why it is refused,
 * without the file name and line the caller adds. The first record must be `device`; `prefix` may
 * stand only right after it. Every other record carries a source and goes to `readSourced`.
 */
const readMapLine = (
  draft: MapDraft,
  head: HeadState,
  content: string,
  line: number,
): string | undefined => {
  const kind = content.split(/\s+/u)[0] ?? "";
  if (!KINDS.has(kind))
    return `unknown record ${quoted(kind)}: write one of ${KIND_LIST}`;
  if (head.position === 0 && kind !== "device")
    return "the first record must be device <name>";
  if (kind === "device") return readDevice(head, content, line);
  if (kind === "prefix") return readPrefix(head, content, line);
  return readSourced(draft, kind, content, line);
};

const finalize = (draft: MapDraft, head: HeadState): RegisterMap => {
  const device = head.device ?? "";
  return {
    device,
    prefix: head.prefix ?? device.toUpperCase(),
    registers: draft.registers,
    values: draft.values,
    structs: [...draft.structDraft.structs.values()],
  };
};

/**
 * Parse the text of a register map, used as `refs/<device>.regs`: one record per line, so that
 * every register fact of a device has one home and names its source. A line that starts with `#`
 * is a comment and a blank line is ignored; words are separated by white space. Every record but
 * `device` and `prefix` ends with ` @ <source>`, the source being the rest of the line, trimmed,
 * 1 to 200 characters and holding no C comment opener or closer:
 *
 *     device <name>                            the first record, once; a lower-case C name
 *     prefix <PREFIX>                          at most once, right after device; upper-case
 *     reg <NAME> <offset> <width> <access> @ <source>
 *     field <REG> <NAME> <lsb> <msb> @ <source>   bits lsb to msb of an earlier register
 *     value <GROUP> <NAME> <number> @ <source>    a constant that is no register
 *     struct <name> <size> @ <source>          a layout of <size> bytes
 *     member <struct> <name> <offset> <type> @ <source>
 *
 * Numbers are decimal with no leading zero or hexadecimal after `0x`. `file` is the name the map
 * is reported under: an error reads `file:line: message` and names the first bad line, or
 * `file: message` for a fault of the whole file.
 */
export const parseRegisterMap = (
  text: string,
  file: string,
): Result<RegisterMap, string> => {
  const draft = emptyMapDraft();
  const head: HeadState = {
    device: undefined,
    deviceLine: 0,
    prefix: undefined,
    prefixLine: 0,
    prefixSeen: false,
    position: 0,
  };
  for (const [index, raw] of text.split("\n").entries()) {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) continue;
    const line = index + 1;
    const problem = readMapLine(draft, head, content, line);
    if (problem !== undefined) return err(`${file}:${line}: ${problem}`);
    head.position += 1;
  }
  const { registers, values, structDraft } = draft;
  if (
    registers.length === 0 &&
    values.length === 0 &&
    structDraft.structs.size === 0
  )
    return err(`${file}: the map declares nothing`);
  const layout = registerMapLayoutProblem([...structDraft.structs.values()]);
  if (layout !== undefined)
    return err(`${file}:${layout.line}: ${layout.message}`);
  return ok(finalize(draft, head));
};
