import { err, ok, type Result } from "../result.js";
import {
  CPIO_HEADER_CHARACTERS,
  CPIO_MAGIC,
  CPIO_TRAILER,
  cpioAligned,
} from "./inventionCpio.js";

/** The reader of the archives `cpioArchive` writes (cpio, newc format): for the tests, and for a check of a built image. */

const FIELD_DIGITS = 8;
/** The thirteen fields of a header, as text; the reader takes lower-case digits too. */
const FIELDS = /^[0-9A-Fa-f]{104}$/u;
/** The places of the fields the reader needs, counted from 0 after the magic. */
const MODE_FIELD = 1;
const DATA_BYTES_FIELD = 6;
const NAME_BYTES_FIELD = 11;

// A byte order mark is part of a name, so it is kept.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** One record read back from an archive: a file, or a folder (no data). */
interface ArchiveRecord {
  readonly name: string;
  readonly mode: number;
  /** A view of the archive, not a copy. */
  readonly data: Uint8Array;
}

/** The numbers of a record header that the reader needs. */
interface Header {
  readonly mode: number;
  /** Bytes of data, without padding. */
  readonly dataBytes: number;
  /** Bytes of the name, its NUL byte counted. */
  readonly nameBytes: number;
}

/** The header of the record at `at`, or what is wrong with it. */
const headerAt = (archive: Uint8Array, at: number): Result<Header, string> => {
  if (at >= archive.length)
    return err(`the archive ends with no ${CPIO_TRAILER} record`);
  const end = at + CPIO_HEADER_CHARACTERS;
  const text = decoder.decode(archive.subarray(at, end));
  if (!text.startsWith(CPIO_MAGIC))
    return err(
      `the record at byte ${at} does not start with the magic ${CPIO_MAGIC}`,
    );
  if (end > archive.length)
    return err(`the record at byte ${at} runs past the end of the archive`);
  const fields = text.slice(CPIO_MAGIC.length);
  if (!FIELDS.test(fields))
    return err(
      `the record at byte ${at} has a header field that is not 8 hex digits`,
    );
  const field = (index: number): number => {
    const start = index * FIELD_DIGITS;
    return Number.parseInt(fields.slice(start, start + FIELD_DIGITS), 16);
  };
  return ok({
    mode: field(MODE_FIELD),
    dataBytes: field(DATA_BYTES_FIELD),
    nameBytes: field(NAME_BYTES_FIELD),
  });
};

/**
 * Read the records of a newc archive, in archive order, folders included. It stops at the
 * TRAILER!!! record and reads nothing after it. Refused, with the byte where the record starts: a
 * record without the magic 070701, a header field that is not 8 hex digits, a record with no name,
 * and a record that runs past the end of the archive; so is an archive that ends with no trailer.
 */
export const readCpio = (
  archive: Uint8Array,
): Result<ArchiveRecord[], string> => {
  const records: ArchiveRecord[] = [];
  let at = 0;
  for (;;) {
    const header = headerAt(archive, at);
    if (!header.ok) return header;
    const { mode, dataBytes, nameBytes } = header.value;
    if (nameBytes < 1) return err(`the record at byte ${at} has no name`);
    const nameAt = at + CPIO_HEADER_CHARACTERS;
    const dataAt = cpioAligned(nameAt + nameBytes);
    const end = dataAt + dataBytes;
    if (end > archive.length)
      return err(`the record at byte ${at} runs past the end of the archive`);
    const name = decoder.decode(
      archive.subarray(nameAt, nameAt + nameBytes - 1),
    );
    if (name === CPIO_TRAILER) return ok(records);
    records.push({ name, mode, data: archive.subarray(dataAt, end) });
    at = cpioAligned(end);
  }
};
