/**
 * Names for the addresses of a kernel image, so that a fault or a hang names a function. The table
 * is read from the output of `nm -n <image>`, one symbol per line:
 *   00100000 T _start
 *   00101a10 T vgpu_wait_used
 *   00104000 D vgpu_queue
 *            U missing
 * The line format is written from knowledge of GNU nm and is unchecked against the installed
 * version. A line of another shape is passed over, never an error.
 */

/** The code symbols of an image: `names[i]` starts at `addresses[i]`, and the addresses ascend. */
export interface SymbolTable {
  readonly addresses: readonly bigint[];
  readonly names: readonly string[];
}

/** A code symbol of `nm`: the address, a type letter for text (T, t) or weak (W, w), the name. */
const CODE_SYMBOL = /^([0-9a-fA-F]{1,16}) [TtWw] (\S+)$/u;
/** Symbols kept; a Linux-class kernel has fewer. */
const SYMBOL_LIMIT = 200_000;
/** The most bytes past a symbol's start that still count as inside it (1 MiB). */
const MAX_OFFSET = 0x10_0000n;
/**
 * An instruction address in a line about a fault: `EIP=<hex>` and `RIP=<hex>` of a register dump,
 * `IP=<selector>:<hex>` of an interrupt record, and `EIP 0x<hex>` and `RIP 0x<hex>` as
 * `qemuFaultSummary` writes them. One that a name already follows is passed over.
 */
const ADDRESS =
  /\b(?:[ER]IP=|IP=[0-9a-fA-F]{1,8}:|[ER]IP 0x)([0-9a-fA-F]{1,16})\b(?! \()/gu;

interface CodeSymbol {
  readonly address: bigint;
  readonly name: string;
}

const byAddress = (left: CodeSymbol, right: CodeSymbol): number => {
  if (left.address === right.address) return 0;
  return left.address < right.address ? -1 : 1;
};

/**
 * The symbol table in the output of `nm -n`: the lines `<hex address> <type letter> <name>` whose
 * type is T, t, W or w, sorted by address. Data symbols, undefined symbols and lines of another
 * shape are passed over; of two symbols at one address the later line wins a lookup. At most
 * 200000 symbols are kept, the first ones of the text.
 */
export const parseNm = (text: string): SymbolTable => {
  const found: CodeSymbol[] = [];
  for (const line of text.split("\n")) {
    if (found.length === SYMBOL_LIMIT) break;
    const [, address, name] = CODE_SYMBOL.exec(line.trimEnd()) ?? [];
    if (address === undefined || name === undefined) continue;
    found.push({ address: BigInt(`0x${address}`), name });
  }
  const sorted = found.toSorted(byAddress);
  return {
    addresses: sorted.map(({ address }) => address),
    names: sorted.map(({ name }) => name),
  };
};

/**
 * The place of an address in the table: the last symbol at or before it, as `name+0x1c`, or the
 * bare name at the symbol's start. Undefined for an address before the first symbol, and for one
 * more than 1 MiB past its symbol, which lies outside the image.
 */
export const symbolFor = (
  table: SymbolTable,
  address: bigint,
): string | undefined => {
  const { addresses, names } = table;
  // Every symbol before `low` starts at or before the address; every one from `high` on, after it.
  let low = 0;
  let high = addresses.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const start = addresses[middle];
    if (start !== undefined && start <= address) low = middle + 1;
    else high = middle;
  }
  const start = addresses[low - 1];
  const name = names[low - 1];
  if (start === undefined || name === undefined) return undefined;
  const offset = address - start;
  if (offset > MAX_OFFSET) return undefined;
  return offset === 0n ? name : `${name}+0x${offset.toString(16)}`;
};

/**
 * One line of a fault report with ` (<symbol>)` after each instruction address that has a symbol:
 * after `EIP=<hex>`, `RIP=<hex>`, `IP=<selector>:<hex>`, `EIP 0x<hex>` and `RIP 0x<hex>`. Other
 * numbers, such as CR2 and stack addresses, are left alone, and so is an address that a name
 * already follows.
 */
export const annotateAddresses = (table: SymbolTable, line: string): string =>
  line.replace(ADDRESS, (found: string, digits: string) => {
    const symbol = symbolFor(table, BigInt(`0x${digits}`));
    return symbol === undefined ? found : `${found} (${symbol})`;
  });
