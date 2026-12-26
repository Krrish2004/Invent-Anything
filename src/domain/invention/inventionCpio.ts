import { err, ok, type Result } from "../result.js";
import { compareUnicodeCodePoints } from "../unicodeCodePointOrder.js";

/** The cpio archive of a guest image, in the newc format that a small kernel can read: the name rules and the writer. The reader is inventionCpioRead.ts. */

/** The most entries one archive takes. */
export const CPIO_MAX_ENTRIES = 4096;
/** The most data the entries of one archive hold together, in bytes (64 MiB). */
export const CPIO_MAX_DATA_BYTES = 64 * 1024 * 1024;
/** The six characters every record header starts with. */
export const CPIO_MAGIC = "070701";
/** Characters of a record header: the magic and thirteen fields of 8 hex digits. */
export const CPIO_HEADER_CHARACTERS = 110;
/** The name of the record that ends an archive. */
export const CPIO_TRAILER = "TRAILER!!!";

const FIELD_DIGITS = 8;
const FILE_MODE = 0o100644;
const EXECUTABLE_MODE = 0o100755;
const FOLDER_MODE = 0o40755;
/** Every record starts at a multiple of this many bytes, and so does its data. */
const ALIGNMENT = 4;
/** The archive is padded to a multiple of this many bytes. */
const BLOCK_BYTES = 512;
/** Bytes a name may have in UTF-8, without the NUL byte that ends it. */
const NAME_MAX_BYTES = 255;
/** Characters of a refused name that an error quotes. */
const QUOTE_CUT = 80;
const NO_DATA = new Uint8Array(0);

const encoder = new TextEncoder();

/** One file of an archive. */
export interface CpioEntry {
  /** The path inside the archive: relative, with forward slashes. */
  readonly name: string;
  readonly data: Uint8Array;
  /** True for a program: its mode is then 0100755 in place of 0100644. */
  readonly executable?: boolean;
}

/** One record to write, with its name already in UTF-8. */
interface Member {
  readonly name: Uint8Array;
  readonly mode: number;
  readonly links: number;
  readonly data: Uint8Array;
}

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

/** A byte count rounded up to a multiple of 4: where the part after a name or after data starts. */
export const cpioAligned = (bytes: number): number =>
  Math.ceil(bytes / ALIGNMENT) * ALIGNMENT;

/**
 * Why a name cannot be the name of an entry, as the words that follow the name; null when it can.
 * A name is relative and uses forward slashes; no segment is empty, `.` or `..`; it holds no NUL
 * byte and at most 255 bytes in UTF-8.
 */
export const cpioNameProblem = (name: string): string | null => {
  if (name === "") return "names no file";
  if (name.includes("\u0000")) return "holds a NUL byte";
  if (name.startsWith("/")) return "starts with a slash";
  const segments = name.split("/");
  if (segments.includes("")) return "has an empty segment";
  if (segments.includes(".") || segments.includes(".."))
    return "has a . or .. segment";
  const bytes = encoder.encode(name).length;
  return bytes > NAME_MAX_BYTES
    ? `is ${bytes} bytes long, and a name holds at most ${NAME_MAX_BYTES}`
    : null;
};

/** The folders a name lies in, the outermost first: `a/b/c` gives `a` and `a/b`. */
export const cpioFolders = (name: string): string[] => {
  const segments = name.split("/").slice(0, -1);
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
};

/** Why these entries cannot be one archive, or null. */
const refusal = (entries: readonly CpioEntry[]): string | null => {
  if (entries.length > CPIO_MAX_ENTRIES)
    return `${entries.length} entries are more than the ${CPIO_MAX_ENTRIES} an archive takes`;
  const names = new Set<string>();
  let bytes = 0;
  for (const { name, data } of entries) {
    const problem = cpioNameProblem(name);
    if (problem !== null) return `the name ${quoted(name)} ${problem}`;
    if (names.has(name)) return `the name ${quoted(name)} is given twice`;
    names.add(name);
    bytes += data.length;
  }
  if (bytes > CPIO_MAX_DATA_BYTES)
    return `the entries hold ${bytes} bytes of data, more than the ${CPIO_MAX_DATA_BYTES} an archive takes`;
  for (const { name } of entries) {
    const folder = cpioFolders(name).find((path) => names.has(path));
    if (folder !== undefined)
      return `the name ${quoted(folder)} is also a folder of ${quoted(name)}`;
  }
  return null;
};

const folderMember = (folder: string): Member => ({
  name: encoder.encode(folder),
  mode: FOLDER_MODE,
  links: 2,
  data: NO_DATA,
});

/** The records of the sorted entries: each folder once, before the first file inside it. */
const membersOf = (sorted: readonly CpioEntry[]): Member[] => {
  const members: Member[] = [];
  const folders = new Set<string>();
  for (const entry of sorted) {
    for (const folder of cpioFolders(entry.name)) {
      if (folders.has(folder)) continue;
      folders.add(folder);
      members.push(folderMember(folder));
    }
    const name = encoder.encode(entry.name);
    const mode = entry.executable === true ? EXECUTABLE_MODE : FILE_MODE;
    members.push({ name, mode, links: 1, data: entry.data });
  }
  return members;
};

/** Bytes one record takes: the header and the name with its NUL byte, then the data, each padded. */
const recordBytes = (member: Member): number =>
  cpioAligned(CPIO_HEADER_CHARACTERS + member.name.length + 1) +
  cpioAligned(member.data.length);

const hex = (value: number): string =>
  value.toString(16).toUpperCase().padStart(FIELD_DIGITS, "0");

/**
 * The 110 characters in front of a record: ino, mode, uid, gid, nlink, mtime, filesize, devmajor,
 * devminor, rdevmajor, rdevminor, namesize and check. The owner, the time stamp, the device numbers
 * and the check sum are 0, so an archive depends on its entries alone.
 */
const headerOf = (member: Member, inode: number): string => {
  const nameBytes = member.name.length + 1;
  const { mode, links, data } = member;
  const fields = [inode, mode, 0, 0, links, 0, data.length, 0, 0, 0, 0];
  return CPIO_MAGIC + [...fields, nameBytes, 0].map(hex).join("");
};

/** Write one record at `at`; the bytes between its parts stay NUL. Returns where the next record starts. */
const writeMember = (
  archive: Uint8Array,
  at: number,
  member: Member,
  inode: number,
): number => {
  const nameAt = at + CPIO_HEADER_CHARACTERS;
  const dataAt = cpioAligned(nameAt + member.name.length + 1);
  archive.set(encoder.encode(headerOf(member, inode)), at);
  archive.set(member.name, nameAt);
  archive.set(member.data, dataAt);
  return cpioAligned(dataAt + member.data.length);
};

/**
 * Pack files into one cpio archive in the newc format, the one the Linux kernel reads as an
 * initramfs. Each record is a header of 110 ASCII characters (the magic 070701 and thirteen fields
 * of 8 upper-case hex digits), the name with a NUL byte, and the data; the name and the data are
 * each padded with NUL bytes to a multiple of 4. The entries are written in code point order of
 * their names. Every folder a name lies in gets a record of its own before its first file (mode
 * 040755, two links, no data); a file has the mode 0100644, or 0100755 when executable, and one
 * link. Records are numbered from 1. The last record is named TRAILER!!!, and the archive is padded
 * to a multiple of 512 bytes. The same entries give the same bytes, in whatever order they come.
 * Refused, with the name: a name `cpioNameProblem` refuses, a name given twice and a name that is
 * also a folder of another; and more than 4096 entries or more than 64 MiB of data.
 */
export const cpioArchive = (
  entries: readonly CpioEntry[],
): Result<Uint8Array, string> => {
  const refused = refusal(entries);
  if (refused !== null) return err(refused);
  const sorted = entries.toSorted((left, right) =>
    compareUnicodeCodePoints(left.name, right.name),
  );
  const members = membersOf(sorted);
  const name = encoder.encode(CPIO_TRAILER);
  const trailer: Member = { name, mode: 0, links: 1, data: NO_DATA };
  const bytes = [...members, trailer].reduce(
    (sum, member) => sum + recordBytes(member),
    0,
  );
  // A new array is all NUL bytes, so every gap is padded already.
  const size = Math.ceil(bytes / BLOCK_BYTES) * BLOCK_BYTES;
  const archive = new Uint8Array(size);
  let at = 0;
  for (const [index, member] of members.entries())
    at = writeMember(archive, at, member, index + 1);
  writeMember(archive, at, trailer, 0);
  return ok(archive);
};
