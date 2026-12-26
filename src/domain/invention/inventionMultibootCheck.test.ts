import { describe, expect, it } from "vitest";

import { checkMultibootImage } from "./inventionMultibootCheck.js";

const MAGIC = 0x1badb002;

interface ElfFields {
  readonly elfClass?: number;
  readonly data?: number;
  readonly type?: number;
  readonly machine?: number;
}

/** A zeroed image that starts with an ELF header: a little-endian 32-bit executable for 386 unless told otherwise. */
const elfImage = (size: number, fields: ElfFields = {}): Uint8Array => {
  const image = new Uint8Array(size);
  const data = fields.data ?? 1;
  image.set([0x7f, 0x45, 0x4c, 0x46, fields.elfClass ?? 1, data, 1]);
  const view = new DataView(image.buffer);
  view.setUint16(16, fields.type ?? 2, data === 1);
  view.setUint16(18, fields.machine ?? 3, data === 1);
  return image;
};

/** A copy of `image` with a multiboot header at `at`; the checksum is the right one unless given. */
const withHeader = (
  image: Uint8Array,
  at: number,
  flags = 0,
  checksum = 2 ** 32 - MAGIC - flags,
): Uint8Array => {
  const copy = Uint8Array.from(image);
  const view = new DataView(copy.buffer);
  view.setUint32(at, MAGIC, true);
  view.setUint32(at + 4, flags, true);
  view.setUint32(at + 8, checksum, true);
  return copy;
};

/** The error message for an image the check refuses. */
const problem = (image: Uint8Array): string => {
  const result = checkMultibootImage(image);
  if (result.ok) throw new Error("the image was accepted");
  return result.error;
};

describe("checkMultibootImage on a loadable image", () => {
  it("finds the header of an ELF32 kernel for 386", () => {
    expect(checkMultibootImage(withHeader(elfImage(8192), 4096))).toEqual({
      ok: true,
      value: { offset: 4096, flags: 0 },
    });
  });

  it("returns the flags and accepts an image shorter than 8192 bytes", () => {
    expect(checkMultibootImage(withHeader(elfImage(4200), 4096, 3))).toEqual({
      ok: true,
      value: { offset: 4096, flags: 3 },
    });
  });

  it("accepts a header at the last offset QEMU tries", () => {
    expect(checkMultibootImage(withHeader(elfImage(8192), 8140))).toEqual({
      ok: true,
      value: { offset: 8140, flags: 0 },
    });
  });

  it("passes over a magic number with a wrong checksum, as QEMU does", () => {
    const decoy = withHeader(elfImage(8192), 4096, 0, 1);
    expect(checkMultibootImage(withHeader(decoy, 4112, 2))).toEqual({
      ok: true,
      value: { offset: 4112, flags: 2 },
    });
  });

  it("reads an image that is a view into a larger buffer", () => {
    const buffer = new Uint8Array(8192 + 100);
    buffer.set(withHeader(elfImage(8192), 4096), 100);
    expect(checkMultibootImage(buffer.subarray(100))).toEqual({
      ok: true,
      value: { offset: 4096, flags: 0 },
    });
  });

  it("accepts a flat image whose header carries load addresses", () => {
    const flat = new Uint8Array(4096);
    expect(checkMultibootImage(withHeader(flat, 0, 0x0001_0003))).toEqual({
      ok: true,
      value: { offset: 0, flags: 0x0001_0003 },
    });
    expect(problem(withHeader(flat, 0, 3))).toContain(
      "not an ELF file (it starts with bytes 02 b0 ad 1b)",
    );
  });
});

describe("checkMultibootImage on a file QEMU cannot load as an ELF", () => {
  it("says an empty file is empty", () => {
    expect(problem(new Uint8Array(0))).toContain("is empty");
  });

  it("names a file that is not an ELF and how to link one", () => {
    const script = Uint8Array.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e]);
    const message = problem(script);
    expect(message).toContain("is not an ELF file");
    expect(message).toContain("(it starts with bytes 23 21 2f 62)");
    expect(message).toContain("link with ld -m elf_i386");
  });

  it("names a 64-bit ELF even when its header is fine", () => {
    const image = elfImage(8192, { elfClass: 2, machine: 62 });
    const message = problem(withHeader(image, 4096));
    expect(message).toContain("is a 64-bit ELF");
    expect(message).toContain("compile with gcc -m32");
  });

  it("names the machine of a 32-bit ELF that is not for 386", () => {
    const x32 = withHeader(elfImage(8192, { machine: 62 }), 4096);
    expect(problem(x32)).toContain("for machine 62, not 386");
    const bigEndian = elfImage(8192, { data: 2, machine: 20 });
    expect(problem(bigEndian)).toContain("for machine 20, not 386");
  });

  it("names a relocatable object", () => {
    const object = withHeader(elfImage(8192, { type: 1 }), 4096);
    expect(problem(object)).toContain("is a relocatable object (ELF type 1)");
  });

  it("names an ELF header that is cut short or has no known class", () => {
    expect(problem(elfImage(20))).toContain("only 20 bytes long");
    expect(problem(elfImage(8192, { elfClass: 7 }))).toContain("ELF class 7");
  });
});

describe("checkMultibootImage on a missing or broken header", () => {
  it("says the header section must come first when the magic is absent", () => {
    const message = problem(elfImage(8192));
    expect(message).toContain("is not in the first 8192 bytes");
    expect(message).toContain("must come first in the linker script");
    expect(message).toContain(".long 0x1BADB002, FLAGS, -(0x1BADB002 +");
  });

  it("refuses a header at or past the end of QEMU's search", () => {
    const edge = problem(withHeader(elfImage(8192), 8144));
    expect(edge).toContain("The multiboot header is at offset 8144, but");
    expect(edge).toContain("only below offset 8144");
    expect(edge).toContain("must come first in the linker script");
    const far = problem(withHeader(elfImage(16_384), 12_288));
    expect(far).toContain("is at offset 12288");
  });

  it("names a header that is not on a 4-byte boundary", () => {
    const message = problem(withHeader(elfImage(8192), 4098));
    expect(message).toContain("offset 4098, which is not a multiple of 4");
    expect(message).toContain(".align 4");
  });

  it("gives the checksum a header with a wrong one must carry", () => {
    const message = problem(withHeader(elfImage(8192), 4096, 3, 0));
    expect(message).toContain("is at offset 4096");
    expect(message).toContain("0x00000000 is wrong for flags 0x00000003");
    expect(message).toContain("it must be 0xe4524ffb");
  });

  it("names a magic number the file ends right after", () => {
    const image = elfImage(4100);
    new DataView(image.buffer).setUint32(4096, MAGIC, true);
    expect(problem(image)).toContain("the image ends before the flags");
  });

  it("says a magic number past QEMU's search is too late, whatever follows it", () => {
    const cut = elfImage(8192);
    new DataView(cut.buffer).setUint32(8188, MAGIC, true);
    const message = problem(cut);
    expect(message).toContain(
      "The multiboot magic 0x1BADB002 is at offset 8188, but QEMU looks for it only below offset 8144",
    );
    expect(message).toContain("must come first in the linker script");
    expect(message).not.toContain("the image ends");
    const misaligned = problem(withHeader(elfImage(16_384), 9001));
    expect(misaligned).toContain("is at offset 9001, but QEMU looks for it");
    expect(misaligned).not.toContain("multiple of 4");
  });

  it("puts a broken header inside QEMU's search before a magic number past it", () => {
    const broken = withHeader(elfImage(16_384), 4096, 3, 0);
    const stray = Uint8Array.from(broken);
    new DataView(stray.buffer).setUint32(12_288, MAGIC, true);
    expect(problem(stray)).toContain("is wrong for flags 0x00000003");
    expect(problem(withHeader(broken, 12_288))).toContain(
      "The multiboot header is at offset 12288, but",
    );
  });
});
