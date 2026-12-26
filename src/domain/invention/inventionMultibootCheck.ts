import { err, ok, type Result } from "../result.js";

/**
 * What `qemu-system-i386 -kernel` needs to load a kernel as multiboot v1 (QEMU's
 * hw/i386/multiboot.c). It reads the first 8192 bytes of the file and tries every multiple of 4
 * below 8192 - 48 for a header: three little-endian words, the magic, the flags and a checksum that
 * makes the three sum to 0 modulo 2^32. Unless flag bit 16 says the header carries its own load
 * addresses, it then loads the file as a 32-bit ELF for machine 386.
 */
const MAGIC = 0x1badb002;
const HEADER_BYTES = 12;
const SEARCH_END = 8192 - 48;
const ADDRESS_FIELDS = 0x0001_0000;
const WORD = 2 ** 32;

const ELF_MAGIC = [0x7f, 0x45, 0x4c, 0x46];
const ELF32_HEADER_BYTES = 52;
const CLASS_32 = 1;
const CLASS_64 = 2;
const BIG_ENDIAN = 2;
const RELOCATABLE = 1;
const MACHINE_386 = 3;

const NEEDS_ELF32 =
  "QEMU -kernel loads a multiboot kernel from a 32-bit ELF for machine 386: compile with gcc -m32 and link with ld -m elf_i386.";
const HEADER_FIRST =
  "The header section must come first in the linker script, for example .text : { *(.multiboot) *(.text .text.*) }, and the header is .align 4 followed by .long 0x1BADB002, FLAGS, -(0x1BADB002 + FLAGS).";

/** Where the multiboot v1 header of a kernel image starts, and its flags word. */
export interface MultibootHeader {
  readonly offset: number;
  readonly flags: number;
}

const wordText = (value: number): string =>
  `0x${value.toString(16).padStart(8, "0")}`;

const byteText = (byte: number): string => byte.toString(16).padStart(2, "0");

/** The flags of a header QEMU accepts at `at`; undefined when it is misaligned, cut or sums wrong. */
const validFlags = (view: DataView, at: number): number | undefined => {
  if (at % 4 !== 0 || at + HEADER_BYTES > view.byteLength) return undefined;
  const flags = view.getUint32(at + 4, true);
  const sum = MAGIC + flags + view.getUint32(at + 8, true);
  return sum % WORD === 0 ? flags : undefined;
};

/** What is wrong with a magic number that does not start a header QEMU accepts. */
const brokenHeader = (view: DataView, at: number): string => {
  const found = `The multiboot magic 0x1BADB002 is at offset ${at}`;
  if (at % 4 !== 0)
    return `${found}, which is not a multiple of 4: put .align 4 before the header.`;
  if (at + HEADER_BYTES > view.byteLength)
    return `${found}, but the image ends before the flags and checksum that follow it.`;
  const flags = view.getUint32(at + 4, true);
  const checksum = view.getUint32(at + 8, true);
  const wanted = (WORD - ((MAGIC + flags) % WORD)) % WORD;
  return `${found}, but its checksum ${wordText(checksum)} is wrong for flags ${wordText(flags)}: the three words must sum to 0 modulo 2^32, so it must be ${wordText(wanted)}, written .long -(0x1BADB002 + FLAGS).`;
};

/** Why QEMU does not find a header or magic number that sits at or past the end of its search. */
const tooLate = (what: string, at: number): string =>
  `The multiboot ${what} is at offset ${at}, but QEMU looks for it only below offset ${SEARCH_END}. ${HEADER_FIRST}`;

/**
 * The first header QEMU would accept, or what is wrong with the nearest thing to one: a whole header
 * past the search end, else a magic number inside the search that starts no header, else a magic
 * number past the search end. The last is judged by its position alone: the caller may have cut the
 * image right after it, and where it sits is the first thing to fix.
 */
const findHeader = (view: DataView): Result<MultibootHeader, string> => {
  let late: number | undefined;
  let broken: number | undefined;
  let stray: number | undefined;
  for (let at = 0; at + 4 <= view.byteLength; at += 1) {
    if (view.getUint32(at, true) !== MAGIC) continue;
    const flags = validFlags(view, at);
    const searched = at < SEARCH_END;
    if (flags !== undefined && searched) return ok({ offset: at, flags });
    if (flags !== undefined) late ??= at;
    else if (searched) broken ??= at;
    else stray ??= at;
  }
  if (late !== undefined) return err(tooLate("header", late));
  if (broken !== undefined) return err(brokenHeader(view, broken));
  if (stray !== undefined) return err(tooLate("magic 0x1BADB002", stray));
  return err(
    `No multiboot header: the magic 0x1BADB002 is not in the first ${view.byteLength} bytes of the kernel image. ${HEADER_FIRST}`,
  );
};

/** Why QEMU's ELF loader would refuse the image; undefined for a linked 32-bit ELF for machine 386. */
const elfProblem = (image: Uint8Array, view: DataView): string | undefined => {
  if (!ELF_MAGIC.every((byte, at) => image[at] === byte)) {
    const start = Array.from(image.subarray(0, 4), byteText).join(" ");
    return `The kernel image is not an ELF file (it starts with bytes ${start}). ${NEEDS_ELF32}`;
  }
  const elfClass = image[4];
  if (elfClass === CLASS_64)
    return `The kernel image is a 64-bit ELF. ${NEEDS_ELF32}`;
  if (image.length < ELF32_HEADER_BYTES)
    return `The kernel image is only ${image.length} bytes long, too short for an ELF header: the link step did not finish.`;
  if (elfClass !== CLASS_32)
    return `The kernel image has ELF class ${elfClass}, neither 32-bit (1) nor 64-bit (2): the file is damaged, so link it again.`;
  const little = image[5] !== BIG_ENDIAN;
  const machine = view.getUint16(18, little);
  if (machine !== MACHINE_386)
    return `The kernel image is a 32-bit ELF for machine ${machine}, not 386 (machine 3). ${NEEDS_ELF32}`;
  if (view.getUint16(16, little) === RELOCATABLE)
    return "The kernel image is a relocatable object (ELF type 1), not a linked kernel: link the objects with ld -m elf_i386 -T and the linker script, then boot the output.";
  return undefined;
};

/**
 * Whether `qemu-system-i386 -kernel` can load a kernel image as multiboot v1, from the first bytes
 * of the file: 8192 are enough, and more only let the message say where a header that comes too
 * late sits. Returns the header's offset and flags, or a message that says what is wrong and how
 * to fix it. With flag bit 16 the header carries its own load addresses, so the file need not be
 * an ELF; those addresses are not checked, and neither are the program headers of an ELF.
 */
export const checkMultibootImage = (
  image: Uint8Array,
): Result<MultibootHeader, string> => {
  if (image.length === 0)
    return err(
      "The kernel image is empty: the link step wrote no bytes, so fix its errors first.",
    );
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const header = findHeader(view);
  if (header.ok && (header.value.flags & ADDRESS_FIELDS) !== 0) return header;
  const problem = elfProblem(image, view);
  return problem === undefined ? header : err(problem);
};
