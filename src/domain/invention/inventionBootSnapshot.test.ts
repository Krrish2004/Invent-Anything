import { describe, expect, it } from "vitest";

import {
  hangLines,
  parseRegisters,
  pciLines,
  type RegisterSample,
} from "./inventionBootSnapshot.js";

/** The answer of `info registers` around the line that holds the instruction pointer. */
const answer = (line: string): string =>
  [
    "",
    "CPU#0",
    "EAX=00000000 EBX=00009500 ECX=00000000 EDX=00000000",
    "ESI=00000000 EDI=00000000 EBP=00000000 ESP=00104ff0",
    line,
    "ES =0010 00000000 ffffffff 00cf9300 DPL=0 DS   [-WA]",
    "CS =0008 00000000 ffffffff 00cf9a00 DPL=0 CS32 [-R-]",
    "CR0=00000011 CR2=00000000 CR3=00000000 CR4=00000000",
    "",
  ].join("\r\n");

const sample = (
  ip: bigint,
  over: Partial<RegisterSample> = {},
): RegisterSample => ({
  ip,
  cpl: 0,
  halted: false,
  interrupts: true,
  ...over,
});

/** Names two functions: `vgpu_wait_used` from 0x101a10 and `kmain` from 0x101b00 up to 0x102000. */
const symbolOf = (address: bigint): string | undefined => {
  if (address < 0x101a10n || address >= 0x102000n) return undefined;
  const inWait = address < 0x101b00n;
  const offset = address - (inWait ? 0x101a10n : 0x101b00n);
  const name = inWait ? "vgpu_wait_used" : "kmain";
  return offset === 0n ? name : `${name}+0x${offset.toString(16)}`;
};

const RUNNING = "the CPU was running at the time limit: ";

describe("parseRegisters", () => {
  it("reads the instruction pointer, the flags and the level of a 32-bit answer", () => {
    const line =
      "EIP=00101a2c EFL=00000202 [-------] CPL=0 II=0 A20=1 SMM=0 HLT=0";
    expect(parseRegisters(answer(line))).toEqual({
      ip: 0x101a2cn,
      cpl: 0,
      halted: false,
      interrupts: true,
    });
  });

  it("reads a 64-bit answer of a halted CPU in user mode with interrupts off", () => {
    const line =
      "RIP=ffffffff80101a2c RFL=00000046 [---Z-P-] CPL=3 II=0 A20=1 SMM=0 HLT=1";
    const dump = [
      "RAX=0000000000000000 RBX=0000000000000000 RCX=0000000000000000 RDX=0000000000000000",
      line,
      "ES =0000 0000000000000000 ffffffff 00c00000",
    ];
    expect(parseRegisters(dump.join("\n"))).toEqual({
      ip: 0xffff_ffff_8010_1a2cn,
      cpl: 3,
      halted: true,
      interrupts: false,
    });
  });

  it("finds no sample in a text with no instruction pointer", () => {
    expect(parseRegisters("")).toBeUndefined();
    expect(parseRegisters("unknown command: 'info'\n")).toBeUndefined();
    const record =
      "     0: v=0e e=0002 i=0 cpl=0 IP=0008:00100123 pc=00100123 SP=0010:00104ff0";
    expect(parseRegisters(record)).toBeUndefined();
    expect(parseRegisters("EIP=\nRIP=xyz\nSKIP=0010\n")).toBeUndefined();
  });

  it("reads upper-case digits, and a missing field as off, level 0 and not halted", () => {
    expect(parseRegisters("EIP=0010ABCD EFL=00000200")).toEqual({
      ip: 0x10abcdn,
      cpl: 0,
      halted: false,
      interrupts: true,
    });
    expect(parseRegisters("EFL=00000200 HLT=1\nEIP=00100000\n")).toEqual({
      ip: 0x100000n,
      cpl: 0,
      halted: false,
      interrupts: false,
    });
  });
});

describe("hangLines", () => {
  it("gives nothing for no sample", () => {
    expect(hangLines([])).toEqual([]);
    expect(hangLines([], symbolOf)).toEqual([]);
  });

  it("says that nothing can wake a CPU halted with interrupts off", () => {
    const off = { halted: true, interrupts: false };
    const samples = [0, 1, 2].map(() => sample(0x100f04n, off));
    expect(hangLines(samples, symbolOf)).toEqual([
      "hang: the CPU is halted with interrupts off at 0x00100f04: nothing can wake it",
    ]);
    expect(hangLines([sample(0x101b08n, off)], symbolOf)).toEqual([
      "hang: the CPU is halted with interrupts off at 0x00101b08 (kmain+0x8): nothing can wake it",
    ]);
  });

  it("says that a CPU halted with interrupts on waits for an interrupt", () => {
    const samples = [0, 1, 2].map(() => sample(0x101b08n, { halted: true }));
    expect(hangLines(samples, symbolOf)).toEqual([
      "hang: the CPU is halted with interrupts on at 0x00101b08 (kmain+0x8): it waits for an interrupt that does not come",
    ]);
  });

  it("says where the CPU stays when every sample has one address", () => {
    const samples = [0, 1, 2].map(() => sample(0x101a2cn));
    expect(hangLines(samples, symbolOf)).toEqual([
      "hang: the CPU stays at 0x00101a2c (vgpu_wait_used+0x1c), 3 of 3 samples",
    ]);
    expect(hangLines(samples)).toEqual([
      "hang: the CPU stays at 0x00101a2c, 3 of 3 samples",
    ]);
    const mixed = [
      sample(0x101b08n, { halted: true }),
      sample(0x101b08n, { halted: true, interrupts: false }),
    ];
    expect(hangLines(mixed)).toEqual([
      "hang: the CPU stays at 0x00101b08, 2 of 2 samples",
    ]);
  });

  it("names the function when every sample lies in it at different addresses", () => {
    const samples = [0x101a2cn, 0x101a30n, 0x101a2cn].map((ip) => sample(ip));
    expect(hangLines(samples, symbolOf)).toEqual([
      "hang: a loop inside vgpu_wait_used (0x00101a2c, 0x00101a30)",
    ]);
    const fromStart = [sample(0x101a10n), sample(0x101a14n)];
    expect(hangLines(fromStart, symbolOf)).toEqual([
      "hang: a loop inside vgpu_wait_used (0x00101a10, 0x00101a14)",
    ]);
    expect(hangLines(samples)).toEqual([
      `${RUNNING}0x00101a2c, 0x00101a30, 0x00101a2c`,
    ]);
  });

  it("quotes the places of a CPU that moves between functions", () => {
    const samples = [0x101a2cn, 0x101b08n, 0x100010n].map((ip) => sample(ip));
    expect(hangLines(samples, symbolOf)).toEqual([
      `${RUNNING}0x00101a2c (vgpu_wait_used+0x1c), 0x00101b08 (kmain+0x8), 0x00100010`,
    ]);
  });

  it("only quotes one sample that is not halted, which proves no hang", () => {
    expect(hangLines([sample(0x101a2cn)], symbolOf)).toEqual([
      `${RUNNING}0x00101a2c (vgpu_wait_used+0x1c)`,
    ]);
  });

  it("marks samples taken in user mode", () => {
    const user = { cpl: 3 };
    const stuck = [sample(0x0804_8010n, user), sample(0x0804_8010n, user)];
    expect(hangLines(stuck, symbolOf)).toEqual([
      "hang: the CPU stays at 0x08048010 in user mode, 2 of 2 samples",
    ]);
    const loop = [sample(0x101b04n, user), sample(0x101b08n, user)];
    expect(hangLines(loop, symbolOf)).toEqual([
      "hang: a loop inside kmain in user mode (0x00101b04, 0x00101b08)",
    ]);
    const both = [sample(0x101a2cn), sample(0x0804_8010n, user)];
    expect(hangLines(both, symbolOf)).toEqual([
      `${RUNNING}0x00101a2c (vgpu_wait_used+0x1c), 0x08048010 in user mode`,
    ]);
  });

  it("writes an address above 32 bits with 16 digits", () => {
    const high = 0xffff_ffff_8010_1a2cn;
    expect(hangLines([sample(high), sample(high)])).toEqual([
      "hang: the CPU stays at 0xffffffff80101a2c, 2 of 2 samples",
    ]);
  });
});

describe("pciLines", () => {
  it("keeps the lines that name a device, its registers and its id", () => {
    const text = [
      "  Bus  0, device   0, function 0:",
      "    Host bridge: PCI device 8086:1237",
      "      PCI subsystem 1af4:1100",
      '      id ""',
      "  Bus  0, device   3, function 0:",
      "    Display controller: PCI device 1af4:1050",
      "      PCI subsystem 1af4:1100",
      "      IRQ 11, pin A",
      "      BAR1: 32 bit memory at 0xfebf1000 [0xfebf1fff].",
      "      BAR4: 64 bit prefetchable memory at 0xfe000000 [0xfe003fff].",
      '      id "gpu0"',
      "",
    ];
    expect(pciLines(text.join("\r\n"))).toEqual([
      "Bus  0, device   0, function 0:",
      "Host bridge: PCI device 8086:1237",
      "Bus  0, device   3, function 0:",
      "Display controller: PCI device 1af4:1050",
      "BAR1: 32 bit memory at 0xfebf1000 [0xfebf1fff].",
      "BAR4: 64 bit prefetchable memory at 0xfe000000 [0xfe003fff].",
      'id "gpu0"',
    ]);
  });

  it("finds nothing in a text that lists no device", () => {
    expect(pciLines("")).toEqual([]);
    expect(pciLines("unknown command: 'info'\n")).toEqual([]);
  });

  it("keeps the last 23 lines of a long answer and counts the lines before them", () => {
    const device = (slot: number): string[] => [
      `  Bus  0, device   ${slot}, function 0:`,
      `    Class 0255: PCI device 1af4:10${slot}0`,
      `      BAR0: I/O at 0xc0${slot}0 [0xc0${slot}f].`,
    ];
    const slots = Array.from({ length: 10 }, (_, slot) => slot);
    const eight = slots.slice(0, 8).flatMap(device).join("\n");
    expect(pciLines(eight)).toHaveLength(24);
    expect(pciLines(eight)[0]).toBe("Bus  0, device   0, function 0:");
    const ten = pciLines(slots.flatMap(device).join("\n"));
    expect(ten).toHaveLength(24);
    expect(ten[0]).toBe("... 7 earlier lines left out");
    expect(ten[1]).toBe("Class 0255: PCI device 1af4:1020");
    expect(ten[23]).toBe("BAR0: I/O at 0xc090 [0xc09f].");
  });
});
