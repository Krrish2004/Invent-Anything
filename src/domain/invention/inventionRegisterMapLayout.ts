import { err, ok, type Result } from "../result.js";
import {
  declareOnce,
  integerOf,
  nameProblem,
  quoted,
  type MapLine,
} from "./inventionRegisterMapWords.js";

/** One member of a struct of a register map. */
export interface MapMember {
  readonly name: string;
  readonly offset: number;
  /** `u8`, `u16`, `u32`, `u64` or the name of a struct declared before the member's own. */
  readonly type: string;
  /** How many of the type stand in a row: 1 unless the type word had a count, as in `u8x3`. */
  readonly count: number;
  readonly source: string;
  readonly line: number;
}

/** One struct of a register map: a layout of `size` bytes, with its members in file order. */
export interface MapStruct {
  readonly name: string;
  readonly size: number;
  readonly source: string;
  readonly line: number;
  readonly members: readonly MapMember[];
}

interface OpenStruct extends MapStruct {
  readonly members: MapMember[];
}

/** The structs of a map while its lines are read, with the first line of every declared name. */
export interface StructDraft {
  readonly declared: Map<string, number>;
  readonly structs: Map<string, OpenStruct>;
}

/** The bytes of each scalar member type; a scalar is aligned to its size. */
const SCALAR_BYTES: Readonly<Record<string, number>> = {
  u8: 1,
  u16: 2,
  u32: 4,
  u64: 8,
};

const isScalar = (type: string): boolean => Object.hasOwn(SCALAR_BYTES, type);

/** A type word with a count: everything before the last `x<count>` is the type. */
const COUNTED = /^(.+)x([1-9]\d{0,8})$/u;

interface MemberType {
  readonly type: string;
  readonly count: number;
}

/**
 * The type and the count of a type word, read against the structs declared so far. A word such as
 * `rgbx2` is two of `rgb` or one of a struct `rgbx2`: whichever is declared, and refused when both are.
 */
const memberType = (
  draft: StructDraft,
  word: string,
): Result<MemberType, string> => {
  const counted = COUNTED.exec(word);
  const readings: MemberType[] = [
    { type: word, count: 1 },
    ...(counted === null
      ? []
      : [{ type: counted[1] ?? "", count: Number(counted[2] ?? "1") }]),
  ];
  const [only, other] = readings.filter(
    ({ type }) => isScalar(type) || draft.structs.has(type),
  );
  if (only === undefined)
    return err(
      `type ${quoted(word)} must be u8, u16, u32, u64 or the name of an earlier struct, with an optional count of at least 1 as in u8x3`,
    );
  if (other !== undefined)
    return err(
      `type ${word} reads as the struct ${word} and as ${other.count} of ${other.type}: rename the struct`,
    );
  return ok(only);
};

/** Reads `struct <name> <size>` into the draft; the answer is why the record is refused. */
export const readStruct = (
  draft: StructDraft,
  { words, source, line }: MapLine,
): string | undefined => {
  const [name = "", sizeWord = ""] = words;
  if (isScalar(name)) return `struct name ${name} is a member type`;
  const bad =
    nameProblem("lower", "struct name", name) ??
    declareOnce(draft.declared, `struct ${name}`, line);
  if (bad !== undefined) return bad;
  const size = integerOf(sizeWord, "size");
  if (!size.ok) return size.error;
  const members: MapMember[] = [];
  draft.structs.set(name, { name, size: size.value, source, line, members });
  return undefined;
};

/**
 * Reads `member <struct> <name> <offset> <type>` into its struct; the answer is why the record is
 * refused. The struct of a member's type stands before the member's own struct, so no struct holds
 * itself and the header can write the structs in file order.
 */
export const readMember = (
  draft: StructDraft,
  { words, source, line }: MapLine,
): string | undefined => {
  const [owner = "", name = "", offsetWord = "", typeWord = ""] = words;
  const struct = draft.structs.get(owner);
  if (struct === undefined)
    return `no earlier line declares the struct ${quoted(owner)}`;
  const bad =
    nameProblem("lower", "member name", name) ??
    declareOnce(draft.declared, `member ${name} of ${owner}`, line);
  if (bad !== undefined) return bad;
  const offset = integerOf(offsetWord, "offset");
  if (!offset.ok) return offset.error;
  const read = memberType(draft, typeWord);
  if (!read.ok) return read.error;
  const { type, count } = read.value;
  const inner = draft.structs.get(type);
  if (inner === struct) return `struct ${owner} cannot be its own member`;
  if (inner !== undefined && inner.line > struct.line)
    return `struct ${type} is declared after struct ${owner}: declare the struct of a member's type first`;
  struct.members.push({
    name,
    offset: offset.value,
    type,
    count,
    source,
    line,
  });
  return undefined;
};

/** The bytes of a member type and the alignment the generated header gives it. */
interface Shape {
  readonly bytes: number;
  readonly align: number;
}

/** A layout fault with the map line that carries it. */
interface LayoutProblem {
  readonly line: number;
  readonly message: string;
}

const PACKED = "needs a packed layout, which the generator does not write";

/** The shape of one struct, or the first fault of its layout; `shapes` holds the structs before it. */
const structShape = (
  struct: MapStruct,
  shapes: ReadonlyMap<string, Shape>,
): Result<Shape, LayoutProblem> => {
  const { name, size, members } = struct;
  const fault = (line: number, message: string) =>
    err<LayoutProblem>({ line, message: `struct ${name} ${message}` });
  let end = 0;
  let align = 1;
  let last = "";
  for (const member of members) {
    const { offset, line, type } = member;
    const at = `the member ${member.name} at offset ${offset}`;
    const bytes = isScalar(type) ? SCALAR_BYTES[type] : undefined;
    const shape =
      bytes === undefined ? shapes.get(type) : { bytes, align: bytes };
    if (shape === undefined)
      return fault(
        line,
        `has ${at} of the type ${type}, which is no struct declared before it`,
      );
    if (offset > end)
      return fault(
        line,
        `has a gap of ${offset - end} bytes before ${member.name}: add a pad member`,
      );
    if (offset < end)
      return fault(
        line,
        `has ${at}, which overlaps ${last}: ${last} ends at offset ${end}`,
      );
    if (offset % shape.align !== 0)
      return fault(
        line,
        `has ${at}, but ${type} is aligned to ${shape.align} bytes: it ${PACKED}`,
      );
    end = offset + shape.bytes * member.count;
    align = Math.max(align, shape.align);
    last = member.name;
  }
  if (members.length === 0) return fault(struct.line, "has no member");
  if (end < size)
    return fault(
      struct.line,
      `has a gap of ${size - end} bytes after ${last}, its last member: add a pad member`,
    );
  if (end > size)
    return fault(
      struct.line,
      `has the size ${size}, but ${last} ends at offset ${end}: it overlaps the end of the struct`,
    );
  if (size % align !== 0)
    return fault(
      struct.line,
      `has the size ${size}, which is no multiple of its alignment of ${align} bytes: it ${PACKED}`,
    );
  return ok({ bytes: size, align });
};

/**
 * The first layout fault of the structs of a map, in file order, or undefined when the header can
 * write every struct as plain C. The members of a struct stand in rising offset order with no gap
 * and no overlap, from offset 0 to its size. A scalar is aligned to its size (also `u64`, which a
 * 32-bit compiler would align to 4), a struct to the largest alignment of its members; an offset or
 * a size that is no multiple of its alignment would need a packed layout. So the 32-bit kernel
 * build and the 64-bit host build lay a struct out alike, with no padding of their own.
 */
export const registerMapLayoutProblem = (
  structs: readonly MapStruct[],
): LayoutProblem | undefined => {
  const shapes = new Map<string, Shape>();
  for (const struct of structs) {
    const shape = structShape(struct, shapes);
    if (!shape.ok) return shape.error;
    shapes.set(struct.name, shape.value);
  }
  return undefined;
};
