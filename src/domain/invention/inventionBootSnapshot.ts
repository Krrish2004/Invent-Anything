/**
 * What QEMU's monitor says about a guest that is still running at the time limit. A hang raises no
 * exception, so the interrupt log has nothing to say; the monitor knows where the CPU is. The
 * answers as they are expected, from `info registers` (one line of it) and `info pci`:
 *   EIP=00101a2c EFL=00000202 [-------] CPL=0 II=0 A20=1 SMM=0 HLT=0
 *   RIP=ffffffff80101a2c RFL=00000046 [---Z-P-] CPL=0 II=0 A20=1 SMM=0 HLT=1
 *     Bus  0, device   3, function 0:
 *       Display controller: PCI device 1af4:1050
 *         BAR1: 32 bit memory at 0xfebf1000 [0xfebf1fff].
 *         id "gpu0"
 * Both formats are written from knowledge of QEMU and are unchecked against the installed version.
 * A text in which nothing is recognised gives nothing, never an error.
 */

/** Where the CPU was at one moment, read from the monitor's register dump. */
export interface RegisterSample {
  /** The instruction pointer: EIP, or RIP in long mode. */
  readonly ip: bigint;
  /** The privilege level the CPU runs at: 0 for the kernel, 3 for user mode. */
  readonly cpl: number;
  /** True after `hlt`, until an interrupt wakes the CPU. */
  readonly halted: boolean;
  /** True when maskable interrupts are enabled: bit 9 of the flags. */
  readonly interrupts: boolean;
}

const IP = /\b[ER]IP=([0-9a-fA-F]{1,16})\b/u;
const FLAGS = /\b[ER]FL=([0-9a-fA-F]{1,16})\b/u;
const CPL = /\bCPL=([0-3])\b/u;
const HALTED = /\bHLT=1\b/u;
const INTERRUPT_FLAG = 0x200n;
const USER_MODE = 3;
/** The largest address written with 8 hex digits; one above it gets 16. */
const MAX_32_BIT = 0xffff_ffffn;

/** Lines of `info pci` that say which devices exist and where their registers are. */
const PCI_WORDS: readonly string[] = ["Bus", "device", "id ", "BAR"];
/** The id line of a device that was given no id: it says nothing. */
const NO_ID = 'id ""';
const PCI_LINES = 24;

/**
 * One sample from the answer of the monitor command `info registers`: the line that holds `EIP=`
 * or `RIP=` gives the instruction pointer, and the same line the flags (`EFL=` or `RFL=`), the
 * privilege level (`CPL=`) and whether the CPU is halted (`HLT=1`). A field that is missing on that
 * line reads as interrupts off, level 0 and not halted. Undefined when no instruction pointer is
 * found.
 */
export const parseRegisters = (text: string): RegisterSample | undefined => {
  for (const line of text.split("\n")) {
    const ip = IP.exec(line)?.[1];
    if (ip === undefined) continue;
    const flags = BigInt(`0x${FLAGS.exec(line)?.[1] ?? "0"}`);
    return {
      ip: BigInt(`0x${ip}`),
      cpl: Number(CPL.exec(line)?.[1] ?? "0"),
      halted: HALTED.test(line),
      interrupts: (flags & INTERRUPT_FLAG) !== 0n,
    };
  }
  return undefined;
};

/** The name of the place an address lies in, such as `vgpu_wait_used+0x1c`, when it has one. */
type SymbolOf = (address: bigint) => string | undefined;

const hex = (address: bigint): string =>
  `0x${address.toString(16).padStart(address > MAX_32_BIT ? 16 : 8, "0")}`;

const inUserMode = (sample: RegisterSample): boolean =>
  sample.cpl === USER_MODE;

/** Where a sample is: its address, the symbol when it has one, and that it is user code. */
const where = (sample: RegisterSample, symbolOf?: SymbolOf): string => {
  const symbol = symbolOf?.(sample.ip);
  const named = symbol === undefined ? "" : ` (${symbol})`;
  const mode = inUserMode(sample) ? " in user mode" : "";
  return `${hex(sample.ip)}${named}${mode}`;
};

/** The function a symbol such as `vgpu_wait_used+0x1c` lies in. */
const functionOf = (symbol: string | undefined): string | undefined =>
  symbol?.replace(/\+0x[0-9a-f]+$/u, "");

/** The function every sample lies in, or undefined when they differ or have no symbol. */
const sharedFunction = (
  samples: readonly RegisterSample[],
  symbolOf: SymbolOf,
): string | undefined => {
  const functions = new Set(
    samples.map((sample) => functionOf(symbolOf(sample.ip))),
  );
  const [only] = functions;
  return functions.size === 1 ? only : undefined;
};

/**
 * What samples of a CPU that never reached `qemu_exit` show, in one line; none for no sample. In
 * this order: every sample halted with interrupts off (nothing can wake the CPU); every sample
 * halted with interrupts on (an interrupt is awaited); two or more samples at one address; two or
 * more samples inside one function, which needs `symbolOf`; else the places the CPU was at. One
 * sample that is not halted proves no hang, so it is only quoted. `symbolOf` names an address, as
 * `symbolFor` does for a symbol table.
 */
export const hangLines = (
  samples: readonly RegisterSample[],
  symbolOf?: SymbolOf,
): string[] => {
  const last = samples.at(-1);
  if (last === undefined) return [];
  const place = where(last, symbolOf);
  const halted = samples.every((sample) => sample.halted);
  if (halted && samples.every((sample) => !sample.interrupts))
    return [
      `hang: the CPU is halted with interrupts off at ${place}: nothing can wake it`,
    ];
  if (halted && samples.every((sample) => sample.interrupts))
    return [
      `hang: the CPU is halted with interrupts on at ${place}: it waits for an interrupt that does not come`,
    ];
  const count = samples.length;
  if (count > 1 && samples.every((sample) => sample.ip === last.ip))
    return [`hang: the CPU stays at ${place}, ${count} of ${count} samples`];
  const shared =
    count > 1 && symbolOf !== undefined
      ? sharedFunction(samples, symbolOf)
      : undefined;
  if (shared !== undefined) {
    const addresses = [...new Set(samples.map((sample) => hex(sample.ip)))];
    const mode = samples.some(inUserMode) ? " in user mode" : "";
    return [`hang: a loop inside ${shared}${mode} (${addresses.join(", ")})`];
  }
  const places = samples.map((sample) => where(sample, symbolOf));
  return [`the CPU was running at the time limit: ${places.join(", ")}`];
};

/**
 * The devices in the answer of the monitor command `info pci`: its lines that hold `Bus`, `device`,
 * `id ` or `BAR`, trimmed, without the id line of a device that has no id. At most 24 lines: of a
 * longer answer the last 23 are kept, since a device a test attaches comes after the machine's
 * own, and a first line counts the ones left out.
 */
export const pciLines = (text: string): string[] => {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== NO_ID)
    .filter((line) => PCI_WORDS.some((word) => line.includes(word)));
  if (lines.length <= PCI_LINES) return lines;
  const kept = lines.slice(1 - PCI_LINES);
  return [`... ${lines.length - kept.length} earlier lines left out`, ...kept];
};
