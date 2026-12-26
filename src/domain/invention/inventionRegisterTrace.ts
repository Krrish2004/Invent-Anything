import { err, ok, type Result } from "../result.js";

/** Characters of a refused line that a message quotes. */
const QUOTE_CUT = 80;
/** Most characters of the text of a MARK. */
const MARK_CHARACTERS = 200;
/** Most characters of the note after an access. */
export const TRACE_NOTE_CHARACTERS = 80;

/** The bits one access moves. */
export type TraceWidth = 8 | 16 | 32 | 64;

/**
 * One access of a driver to a register of its device: a write of `value`, or a read that the device
 * answered with `value`. The values are bigint, because a 64-bit value passes the safe range of a
 * number: never give an entry to JSON.stringify.
 */
export interface TraceAccess {
  readonly kind: "read" | "write";
  readonly width: TraceWidth;
  /** The name of the address range, such as bar0. */
  readonly region: string;
  /** Bytes from the start of the region. */
  readonly offset: number;
  readonly value: bigint;
  /** On a write only: the bits that count when a replay compares the write. */
  readonly mask?: bigint;
  /** Free text, such as x33 on a read that stands for 33 equal reads. */
  readonly note?: string;
}

/** A marker between accesses, such as `modeset start`. */
export interface TraceMark {
  readonly kind: "mark";
  readonly text: string;
}

/** One line of a register trace that is neither blank nor a comment. */
export type TraceEntry = TraceAccess | TraceMark;

interface AccessWord {
  readonly kind: TraceAccess["kind"];
  readonly width: TraceWidth;
}

const WIDTHS: readonly TraceWidth[] = [8, 16, 32, 64];
const FORMS = {
  write: "W<width> <region>+0x<offset> 0x<value>[ & 0x<mask>][ # <note>]",
  read: "R<width> <region>+0x<offset> -> 0x<value>[ # <note>]",
} as const;
const REGISTER_RULE =
  "a region of 1 to 16 lower-case letters, digits and _ that starts with a letter, then +0x and hex digits";
const ACCESS_WORD = /^([RW])(\d+)$/u;
const REGISTER = /^([a-z][a-z0-9_]{0,15})\+(0x[0-9a-fA-F]+)$/u;
const HEX = /^0x[0-9a-fA-F]+$/u;
const LEADING_ZEROS = /^0+(?=.)/u;
const MAX_OFFSET = BigInt(Number.MAX_SAFE_INTEGER);
/** Stands for every number of more than 64 bits: it fits no width and no offset. */
const OVER_64_BITS = 1n << 64n;

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

const hex = (value: bigint): string => `0x${value.toString(16)}`;

/** The number of a `0x` text, 2^64 for every number of more than 64 bits, undefined for other text. */
const hexOf = (text: string | undefined): bigint | undefined => {
  if (text === undefined || !HEX.test(text)) return undefined;
  const digits = text.slice(2).replace(LEADING_ZEROS, "");
  return digits.length > 16 ? OVER_64_BITS : BigInt(`0x${digits}`);
};

const fits = (value: bigint, width: TraceWidth): boolean =>
  value >> BigInt(width) === 0n;

/** The name of the register an access touches, such as `bar0+0x70008`. */
export const registerOf = (
  access: Pick<TraceAccess, "region" | "offset">,
): string => `${access.region}+0x${access.offset.toString(16)}`;

/**
 * The reverse of registerOf, for a register name that an option of the command gives. Upper-case
 * digits and leading zeros are taken too; the offset may not pass Number.MAX_SAFE_INTEGER.
 */
export const parseRegister = (
  text: string,
): Result<{ readonly region: string; readonly offset: number }, string> => {
  const found = REGISTER.exec(text);
  const region = found?.[1];
  const offset = hexOf(found?.[2]);
  if (region === undefined || offset === undefined)
    return err(
      `${quoted(text)} is not a register such as bar0+0x70008 (${REGISTER_RULE})`,
    );
  if (offset > MAX_OFFSET)
    return err(`the offset of ${quoted(text)} is above ${hex(MAX_OFFSET)}`);
  return ok({ region, offset: Number(offset) });
};

const readMark = (text: string): Result<TraceMark, string> => {
  const mark = text.slice("MARK".length).trim();
  if (mark === "") return err("a MARK needs a text");
  if (mark.length > MARK_CHARACTERS)
    return err(
      `the text of a MARK has ${mark.length} characters, more than ${MARK_CHARACTERS}`,
    );
  return ok({ kind: "mark", text: mark });
};

/** The kind and the width that the first word of an access line gives. */
const readAccessWord = (word: string): Result<AccessWord, string> => {
  const found = ACCESS_WORD.exec(word);
  if (found === null)
    return err(
      "unknown first word (a line starts with W<width>, R<width>, MARK or #)",
    );
  const width = WIDTHS.find((bits) => String(bits) === found[2]);
  if (width === undefined) return err("the width is not 8, 16, 32 or 64");
  return ok({ kind: found[1] === "W" ? "write" : "read", width });
};

/** The value of an access and the mask of a write, from the words after the register. */
const readValues = (
  { kind, width }: AccessWord,
  words: readonly string[],
): Result<{ value: bigint; mask?: bigint }, string> => {
  const texts = kind === "write" ? words : words.slice(1);
  const value = hexOf(texts[0]);
  const mask = hexOf(texts[2]);
  const arrow = kind === "write" || words[0] === "->";
  const plain = texts.length === 1;
  const masked = texts.length === 3 && texts[1] === "&" && mask !== undefined;
  if (value === undefined || !arrow || !(plain || masked))
    return err(`the line is not ${JSON.stringify(FORMS[kind])}`);
  if (!fits(value, width)) return err(`the value does not fit ${width} bits`);
  if (mask === undefined) return ok({ value });
  if (kind === "read") return err("a read takes no mask");
  if (!fits(mask, width)) return err(`the mask does not fit ${width} bits`);
  return ok({ value, mask });
};

/**
 * The register a text names, or what is wrong with it. This error quotes nothing: parseTraceLine
 * quotes the line it reads and parseRegister quotes the option it was given, so a message of a
 * refused line stays short.
 */
const readRegister = (
  text: string,
): Result<{ readonly region: string; readonly offset: number }, string> => {
  const found = REGISTER.exec(text);
  const region = found?.[1];
  const offset = hexOf(found?.[2]);
  if (region === undefined || offset === undefined)
    return err("the region is not a register name such as bar0+0x70008");
  if (offset > MAX_OFFSET)
    return err(`the offset of the register is above ${hex(MAX_OFFSET)}`);
  return ok({ region, offset: Number(offset) });
};

/**
 * One access line: the words before ` # ` stand one space apart, the rest is the note. A ` #` at
 * the end is a note that trims to nothing, so it is dropped and the line has no note.
 */
const readAccess = (text: string): Result<TraceAccess, string> => {
  const body = text.endsWith(" #") ? text.slice(0, -2) : text;
  const noteAt = body.indexOf(" # ");
  const head = noteAt === -1 ? body : body.slice(0, noteAt);
  const [first = "", register = "", ...words] = head.split(" ");
  const word = readAccessWord(first);
  if (!word.ok) return word;
  const values = readValues(word.value, words);
  if (!values.ok) return values;
  const place = readRegister(register);
  if (!place.ok) return place;
  const note = noteAt === -1 ? undefined : body.slice(noteAt + 3).trim();
  if (note !== undefined && note.length > TRACE_NOTE_CHARACTERS)
    return err(
      `the note has ${note.length} characters, more than ${TRACE_NOTE_CHARACTERS}`,
    );
  return ok({
    ...word.value,
    ...place.value,
    ...values.value,
    ...(note !== undefined && note !== "" && { note }),
  });
};

/**
 * Read one line of a register trace: what a driver did to its device, recorded once so that host
 * tests can replay it. The line comes without its line end; white space at its end (a CR too) is
 * dropped. A blank line and a comment line (`#` first) give null. The other lines, with one space
 * between their parts and none before the first:
 *
 *     MARK <text>                                  a marker, the text 1 to 200 characters
 *     W<width> <region>+0x<offset> 0x<value>       the driver wrote the value
 *     W<width> <region>+0x<offset> 0x<value> & 0x<mask>
 *                                                  the same; a replay compares the bits of the mask only
 *     R<width> <region>+0x<offset> -> 0x<value>    the driver read and the device gave the value
 *
 * The width is 8, 16, 32 or 64. The region is a lower-case letter, then lower-case letters, digits
 * and `_`, 16 characters at most (bar0 to bar5, rom, cfg, io). Offset, value and mask are hex
 * digits in either case, leading zeros allowed. ` # <note>` may end an access, the note 80
 * characters at most: `R32 bar0+0x70008 -> 0xc0000000 # x12` stands for 12 equal reads. A note
 * that trims to nothing is no note at all.
 *
 * A refused line gives a message that says what is wrong and quotes the line, cut at 80 characters.
 * It names no file and no line number: the caller adds them.
 */
export const parseTraceLine = (
  line: string,
): Result<TraceEntry | null, string> => {
  const text = line.trimEnd();
  if (text === "" || text.startsWith("#")) return ok(null);
  const marked = text === "MARK" || text.startsWith("MARK ");
  const entry = marked ? readMark(text) : readAccess(text);
  return entry.ok ? entry : err(`${entry.error}: ${quoted(text)}`);
};

/**
 * The line of an entry in the writer's form: lower-case hex digits with no leading zeros.
 * parseTraceLine of it gives the entry back.
 */
export const formatTraceEntry = (entry: TraceEntry): string => {
  if (entry.kind === "mark") return `MARK ${entry.text}`;
  const { kind, width, value, mask, note } = entry;
  const start = `${kind === "write" ? "W" : "R"}${width} ${registerOf(entry)}`;
  const arrow = kind === "write" ? "" : " ->";
  const masked = mask === undefined ? "" : ` & ${hex(mask)}`;
  const noted = note === undefined ? "" : ` # ${note}`;
  return `${start}${arrow} ${hex(value)}${masked}${noted}`;
};
