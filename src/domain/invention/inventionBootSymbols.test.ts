import { describe, expect, it } from "vitest";

import {
  annotateAddresses,
  parseNm,
  symbolFor,
} from "./inventionBootSymbols.js";

/** What `nm -n` prints for a small kernel, with lines that are no code symbol. */
const NM = [
  "00100000 A kernel_start",
  "00100000 T _start",
  "0010000c t halt",
  "00101a10 T vgpu_wait_used",
  "00101b00 T kmain",
  "00101c00 W weak_handler",
  "00101c40 w local_weak",
  "00104000 D vgpu_queue",
  "00104100 B stack_bottom",
  "00104200 r table",
  "         U missing",
  "nm: kernel.elf: no symbols",
  "00101d00 T",
  "zz101d00 T bad_address",
  "00101e00 T two words",
  "",
].join("\n");

const TABLE = parseNm(NM);
const TABLE_64 = parseNm(
  "ffffffff80101b00 T kmain\nffffffff80100000 T _start\n",
);

describe("parseNm", () => {
  it("keeps the code symbols and passes over data symbols, undefined symbols and broken lines", () => {
    expect(TABLE).toEqual({
      addresses: [
        0x100000n,
        0x10000cn,
        0x101a10n,
        0x101b00n,
        0x101c00n,
        0x101c40n,
      ],
      names: [
        "_start",
        "halt",
        "vgpu_wait_used",
        "kmain",
        "weak_handler",
        "local_weak",
      ],
    });
  });

  it("sorts by address, also the 16-digit addresses of a 64-bit image", () => {
    expect(TABLE_64).toEqual({
      addresses: [0xffff_ffff_8010_0000n, 0xffff_ffff_8010_1b00n],
      names: ["_start", "kmain"],
    });
  });

  it("reads Windows line ends, and gives an empty table for a text with no symbol", () => {
    expect(parseNm("00100000 T _start\r\n0010000C t halt\r\n").names).toEqual([
      "_start",
      "halt",
    ]);
    expect(parseNm("")).toEqual({ addresses: [], names: [] });
    expect(parseNm("nm: 'kernel.elf': No such file\n").names).toEqual([]);
  });

  it("keeps at most 200000 symbols, the first ones of the text", () => {
    const lines = Array.from(
      { length: 200_001 },
      (_, at) => `${at.toString(16).padStart(8, "0")} T f${at}`,
    );
    const table = parseNm(lines.join("\n"));
    expect(table.names).toHaveLength(200_000);
    expect(table.addresses).toHaveLength(200_000);
    expect(table.names.at(-1)).toBe("f199999");
  });
});

describe("symbolFor", () => {
  it("gives the bare name at the start of a symbol", () => {
    expect(symbolFor(TABLE, 0x101a10n)).toBe("vgpu_wait_used");
    expect(symbolFor(TABLE, 0x100000n)).toBe("_start");
    expect(symbolFor(TABLE, 0x101c40n)).toBe("local_weak");
  });

  it("gives the name and the offset between two symbols and after the last one", () => {
    expect(symbolFor(TABLE, 0x101a2cn)).toBe("vgpu_wait_used+0x1c");
    expect(symbolFor(TABLE, 0x101affn)).toBe("vgpu_wait_used+0xef");
    expect(symbolFor(TABLE, 0x101c44n)).toBe("local_weak+0x4");
    expect(symbolFor(TABLE_64, 0xffff_ffff_8010_1b08n)).toBe("kmain+0x8");
  });

  it("gives nothing before the first symbol or in an empty table", () => {
    expect(symbolFor(TABLE, 0xf_ffffn)).toBeUndefined();
    expect(symbolFor(TABLE, 0n)).toBeUndefined();
    expect(symbolFor(TABLE_64, 0x101b08n)).toBeUndefined();
    expect(symbolFor(parseNm(""), 0x100000n)).toBeUndefined();
  });

  it("gives nothing more than 1 MiB past the symbol", () => {
    expect(symbolFor(TABLE, 0x201c40n)).toBe("local_weak+0x100000");
    expect(symbolFor(TABLE, 0x201c41n)).toBeUndefined();
    expect(symbolFor(TABLE, 0xffff_ffff_8010_1b08n)).toBeUndefined();
  });

  it("names the later line of two symbols at one address", () => {
    const table = parseNm("00100000 T _start\n00100000 T kernel_entry\n");
    expect(symbolFor(table, 0x100004n)).toBe("kernel_entry+0x4");
  });
});

describe("annotateAddresses", () => {
  it("names the address of a fault summary line, and leaves CR2 alone", () => {
    const line =
      "exception 0x0e (page fault) at EIP 0x00101a2c, error code 0x0002, CR2 0x00101b00";
    expect(annotateAddresses(TABLE, line)).toBe(
      "exception 0x0e (page fault) at EIP 0x00101a2c (vgpu_wait_used+0x1c), error code 0x0002, CR2 0x00101b00",
    );
    const long =
      "then exception 0x08 (double fault) at RIP 0xffffffff80101b08, error code 0x0000";
    expect(annotateAddresses(TABLE_64, long)).toBe(
      "then exception 0x08 (double fault) at RIP 0xffffffff80101b08 (kmain+0x8), error code 0x0000",
    );
  });

  it("names the address after EIP= and RIP= of a register dump line", () => {
    const line =
      "EIP=00101b00 EFL=00000006 [-----P-] CPL=0 II=0 A20=1 SMM=0 HLT=0";
    expect(annotateAddresses(TABLE, line)).toBe(
      "EIP=00101b00 (kmain) EFL=00000006 [-----P-] CPL=0 II=0 A20=1 SMM=0 HLT=0",
    );
    const long = "RIP=ffffffff80100004 RFL=00000246 [---Z-P-] CPL=0";
    expect(annotateAddresses(TABLE_64, long)).toBe(
      "RIP=ffffffff80100004 (_start+0x4) RFL=00000246 [---Z-P-] CPL=0",
    );
  });

  it("names the address after IP=<selector>: of an interrupt record, and no other number", () => {
    const line =
      "     0: v=0e e=0002 i=0 cpl=0 IP=0008:00101a2c pc=00101a2c SP=0010:00101b00 CR2=00101b00";
    expect(annotateAddresses(TABLE, line)).toBe(
      "     0: v=0e e=0002 i=0 cpl=0 IP=0008:00101a2c (vgpu_wait_used+0x1c) pc=00101a2c SP=0010:00101b00 CR2=00101b00",
    );
    const dump = "ESI=00101b00 EDI=00101b00 EBP=00101b00 ESP=00101b00";
    expect(annotateAddresses(TABLE, dump)).toBe(dump);
  });

  it("names every address of a line, and none twice", () => {
    const line = "EIP=00100000 then at EIP 0x0010000c";
    const named = "EIP=00100000 (_start) then at EIP 0x0010000c (halt)";
    expect(annotateAddresses(TABLE, line)).toBe(named);
    expect(annotateAddresses(TABLE, named)).toBe(named);
  });

  it("leaves a line as it is when no address in it has a symbol", () => {
    const early = "exception 0x06 (invalid opcode) at EIP 0x000ffff0";
    expect(annotateAddresses(TABLE, early)).toBe(early);
    const none = "no CPU exception or triple fault in the QEMU log";
    expect(annotateAddresses(TABLE, none)).toBe(none);
    const line = "EIP=00101b00 EFL=00000006";
    expect(annotateAddresses(parseNm(""), line)).toBe(line);
    expect(annotateAddresses(TABLE, "")).toBe("");
  });
});
