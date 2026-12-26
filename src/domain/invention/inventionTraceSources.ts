import { err, ok, type Result } from "../result.js";

/** A memory region of a device: a name, the physical base, and the length in bytes. */
export interface TraceRegion {
  readonly name: string;
  readonly base: bigint;
  readonly length: bigint;
}

/** One line of a source log in its trace form, or why it is not one. */
export type SourceLine =
  | { readonly kind: "entry"; readonly text: string }
  | { readonly kind: "outside" }
  | { readonly kind: "other" };

const REGION = /^([a-z][a-z0-9_]{0,15})=0x([0-9a-fA-F]+):0x([0-9a-fA-F]+)$/u;
const DEVICE = /^([0-9a-fA-F]{4}):([0-9a-fA-F]{4})$/u;
const HEX = /^0x[0-9a-fA-F]+$/u;
const HEX8 = /^[0-9a-fA-F]{8}$/u;
const HEXNUM = /^[0-9a-fA-F]+$/u;
const PCIDEV_FIELDS = 19;
const BITS = new Map([
  ["1", 8],
  ["2", 16],
  ["4", 32],
  ["8", 64],
]);

/** A hex text after 0x to its number, or undefined when it is not such a text. */
const hexOf = (text: string): bigint | undefined =>
  HEX.test(text) ? BigInt(`0x${text.slice(2)}`) : undefined;

/** The width in bits of a log width in bytes (1, 2, 4 or 8), else undefined. */
const bitsOf = (bytes: string): number | undefined => BITS.get(bytes);

/** The entry line of an access inside a region, in the writer's form. */
const entryOf = (
  kind: "R" | "W",
  bits: number,
  register: string,
  value: bigint,
): string =>
  kind === "W"
    ? `W${bits} ${register} 0x${value.toString(16)}`
    : `R${bits} ${register} -> 0x${value.toString(16)}`;

/**
 * Parse one command-line region `<name>=0x<base>:0x<length>`: the name by the
 * region rule of the trace format, the length above 0.
 */
export const parseTraceRegion = (text: string): Result<TraceRegion, string> => {
  const found = REGION.exec(text);
  const name = found?.[1];
  const base = found?.[2];
  const length = found?.[3];
  if (name === undefined || base === undefined || length === undefined)
    return err(
      `${text} is not a region such as bar0=0x0:0x1000: a name of 1 to 16 lower-case letters, digits and _, then =0x<base>:0x<length>`,
    );
  const size = BigInt(`0x${length}`);
  if (size === 0n) return err(`the length of ${text} must be above 0`);
  return ok({ name, base: BigInt(`0x${base}`), length: size });
};

/** One resource of a PCIDEV line: the region it names, or undefined when left out. */
const resourceOf = (
  fields: readonly string[],
  index: number,
): TraceRegion | undefined => {
  const start = fields[4 + index];
  const length = fields[11 + index];
  if (start === undefined || length === undefined) return undefined;
  if (!HEXNUM.test(start) || !HEXNUM.test(length)) return undefined;
  const base = BigInt(`0x${start}`);
  const size = BigInt(`0x${length}`);
  // Bit 0 of a printed start is a resource flag bit, not an I/O marker.
  if (size === 0n) return undefined;
  return {
    name: index < 6 ? `bar${index}` : "rom",
    base: base & ~0xfn,
    length: size,
  };
};

/**
 * The regions of an mmiotrace PCIDEV line for the device `<vendor>:<device>` (four
 * hex digits each, either case), or null for any other line and for another device.
 * Checked against mmio_print_pcidev in kernel/trace/trace_mmiotrace.c: PCIDEV, bus
 * and devfn as 4 hex digits, vendor and device as 8, the irq, seven resource starts
 * and seven lengths (hex without 0x), then the driver name, one space between; a
 * device with no driver printed " ", so its line holds one field less and is read
 * the same. A printed start is the address OR'd with the resource's low flag bits
 * (PCI_REGION_FLAG_MASK, 0x0f), so the base is the start with its four low bits
 * cleared. The IO and MEM type bits (0x100 and 0x200) are not printed, so an I/O
 * range cannot be told from a memory one and every resource with a length above 0
 * is kept: an I/O port range has a low base that no MMIO address of the device
 * reaches, so it never matches. Resources 0 to 5 are bar0 to bar5, 6 is rom; a
 * length of 0 (an unset resource) is left out.
 */
export const pciDeviceRegions = (
  line: string,
  device: string,
): TraceRegion[] | null => {
  const fields = line.trim().split(" ");
  if (fields.length !== PCIDEV_FIELDS && fields.length !== PCIDEV_FIELDS - 1)
    return null;
  if (fields[0] !== "PCIDEV") return null;
  const found = DEVICE.exec(device);
  if (found === null) return null;
  const ids = fields[2];
  if (ids === undefined || !HEX8.test(ids)) return null;
  if (ids.toLowerCase() !== `${found[1]}${found[2]}`.toLowerCase()) return null;
  const regions: TraceRegion[] = [];
  for (let index = 0; index < 7; index += 1) {
    const region = resourceOf(fields, index);
    if (region !== undefined) regions.push(region);
  }
  return regions;
};

/** The MARK line of an mmiotrace log: `MARK <timestamp> <text>`, text to the end. */
const mmioMark = (text: string): SourceLine => {
  const rest = text.slice("MARK".length);
  if (!rest.startsWith(" ")) return { kind: "other" };
  const body = rest.slice(1);
  const space = body.indexOf(" ");
  if (space === -1) return { kind: "other" };
  const mark = body.slice(space + 1).trim();
  if (mark === "") return { kind: "other" };
  return { kind: "entry", text: `MARK ${mark}` };
};

/**
 * One line of an mmiotrace log (format 20070824), checked against
 * kernel/trace/trace_mmiotrace.c: mmio_print_rw, mmio_print_map and
 * mmio_print_mark print what follows: `R`/`W` with width in bytes, timestamp, map
 * id, physical, value, pc and pid is a read or a write; `MARK <timestamp> <text>`
 * is a marker. A read or write whose physical address lies in a region gives its
 * entry line with the offset from the base; one in no region gives `outside`; a MARK
 * gives `MARK <text>`; every other line (a VERSION, LSPCI, PCIDEV, MAP, UNMAP or
 * UNKNOWN line, a blank or broken line, a MARK with no text, a width that is not 1,
 * 2, 4 or 8, a value that does not fit) gives `other`. It never throws.
 */
export const mmioTraceLine = (
  line: string,
  regions: readonly TraceRegion[],
): SourceLine => {
  const text = line.trimEnd();
  if (text === "") return { kind: "other" };
  if (text.startsWith("MARK")) return mmioMark(text);
  const fields = text.split(" ");
  if (fields.length !== 8) return { kind: "other" };
  const [kind = "", width = "", , , physicalText = "", valueText = ""] = fields;
  if (kind !== "R" && kind !== "W") return { kind: "other" };
  const bits = bitsOf(width);
  if (bits === undefined) return { kind: "other" };
  const physical = hexOf(physicalText);
  const value = hexOf(valueText);
  if (physical === undefined || value === undefined) return { kind: "other" };
  if (value >> BigInt(bits) !== 0n) return { kind: "other" };
  const region = regions.find(
    (r) => r.base <= physical && physical < r.base + r.length,
  );
  if (region === undefined) return { kind: "outside" };
  const register = `${region.name}+0x${(physical - region.base).toString(16)}`;
  return { kind: "entry", text: entryOf(kind, bits, register, value) };
};

const VFIO_WRITE = "vfio_region_write";
const VFIO_READ = "vfio_region_read";
const VFIO_VALUE = ") = 0x";
const VFIO_WRITE_ARGS =
  /^(.*):region(\d+)\+0x([0-9a-fA-F]+), 0x([0-9a-fA-F]+), (\d+)$/u;
const VFIO_READ_ARGS = /^(.*):region(\d+)\+0x([0-9a-fA-F]+), (\d+)$/u;

/** The region name a vfio region index gives: bar0 to bar5, rom, cfg, vga, else region<index>. */
const vfioRegionName = (index: string): string => {
  const number = Number(index);
  if (number >= 0 && number <= 5) return `bar${number}`;
  if (number === 6) return "rom";
  if (number === 7) return "cfg";
  if (number === 8) return "vga";
  return `region${index}`;
};

/** The register a vfio access names, or undefined when the offset is not hex. */
const vfioRegister = (
  index: string,
  offsetText: string,
): string | undefined => {
  const offset = hexOf(`0x${offsetText}`);
  return offset === undefined
    ? undefined
    : `${vfioRegionName(index)}+0x${offset.toString(16)}`;
};

/** The entry line of a vfio access, or `other` when the width or value does not fit. */
const vfioEntry = (
  kind: "R" | "W",
  register: string,
  valueText: string,
  bytesText: string,
): SourceLine => {
  const bits = bitsOf(bytesText);
  const value = hexOf(`0x${valueText}`);
  if (bits === undefined || value === undefined || value >> BigInt(bits) !== 0n)
    return { kind: "other" };
  return { kind: "entry", text: entryOf(kind, bits, register, value) };
};

/**
 * One line of a QEMU log of a device passed through with vfio. The two format
 * strings were read out of a QEMU 10.2.1 binary: the log backend prints the event
 * name, one separator space, and the trace-events format, which itself begins with
 * a space, so a real line holds two spaces before "(", as in
 * "vfio_region_write  (0000:01:00.0:region0+0x70008, 0x80000000, 4)" and
 * "vfio_region_read  (0000:01:00.0:region0+0x70008, 4) = 0xc0000000". Any spacing
 * and any text before the event name is absorbed. Region index 0 to 5 is bar0 to
 * bar5, 6 is rom, 7 is cfg, 8 is vga, any other is region<index>. Everything else
 * is `other`; this source never gives `outside`.
 */
export const vfioTraceLine = (line: string): SourceLine => {
  const text = line.trimEnd();
  const writeAt = text.indexOf(VFIO_WRITE);
  if (writeAt >= 0) {
    const open = writeAt + VFIO_WRITE.length;
    const close = text.lastIndexOf(")");
    const found =
      close > open ? VFIO_WRITE_ARGS.exec(text.slice(open, close)) : null;
    if (found === null) return { kind: "other" };
    const register = vfioRegister(found[2] ?? "", found[3] ?? "");
    if (register === undefined) return { kind: "other" };
    return vfioEntry("W", register, found[4] ?? "", found[5] ?? "");
  }
  const readAt = text.indexOf(VFIO_READ);
  if (readAt >= 0) {
    const open = readAt + VFIO_READ.length;
    const at = text.indexOf(VFIO_VALUE, open);
    if (at < 0) return { kind: "other" };
    const found = VFIO_READ_ARGS.exec(text.slice(open, at));
    if (found === null) return { kind: "other" };
    const register = vfioRegister(found[2] ?? "", found[3] ?? "");
    if (register === undefined) return { kind: "other" };
    return vfioEntry(
      "R",
      register,
      text.slice(at + VFIO_VALUE.length),
      found[4] ?? "",
    );
  }
  return { kind: "other" };
};
