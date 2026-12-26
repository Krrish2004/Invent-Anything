import { splitCommas } from "./inventionCHeaderScan.js";
import { collapse, type CHeaderDefine } from "./inventionCHeaderText.js";
import { evaluateCInteger } from "./inventionCHeaderValue.js";

/** A `#define` of a header. */
export interface CHeaderMacro extends CHeaderDefine {
  /** The value of the text, for an object-like macro whose text `evaluateCInteger` can decide. */
  readonly value?: bigint;
}

/** One name of an enum. */
export interface CHeaderEnumerator {
  readonly name: string;
  /** Its initializer as written, collapsed, when it has one. */
  readonly text?: string;
  /** The initializer evaluated, or the value before it plus 1; left out when that is not known. */
  readonly value?: bigint;
}

/** The named constants of one header while it is read, in source order: the map and the list grow. */
export interface CConstants {
  readonly defines: readonly CHeaderDefine[];
  /** Macro names defined more than once with different texts: they have no value. */
  readonly conflicted: ReadonlySet<string>;
  /** The values known so far, of macros and of enumerators. */
  readonly known: Map<string, bigint>;
  /** The macros read so far. */
  readonly macros: CHeaderMacro[];
}

/** The constants of a header before any is read. */
export const startConstants = (
  defines: readonly CHeaderDefine[],
): CConstants => {
  const texts = new Map<string, string>();
  const conflicted = new Set<string>();
  for (const { name, text } of defines) {
    const earlier = texts.get(name);
    if (earlier !== undefined && earlier !== text) conflicted.add(name);
    texts.set(name, text);
  }
  return { defines, conflicted, known: new Map(), macros: [] };
};

/**
 * Reads every `#define` before `line` that is not read yet, in order. An object-like macro gets a
 * value when its text can be decided from the macros and the enumerators read by then; one that
 * cannot hides an earlier constant of its name, as it does in C.
 */
export const readMacros = (constants: CConstants, line: number): void => {
  const { defines, conflicted, known, macros } = constants;
  const lookup = (name: string): bigint | undefined => known.get(name);
  while (macros.length < defines.length) {
    const define = defines[macros.length];
    if (define === undefined || define.line >= line) return;
    const plain = define.params === undefined;
    const value =
      plain && !conflicted.has(define.name)
        ? evaluateCInteger(define.text, lookup)
        : undefined;
    if (value !== undefined) known.set(define.name, value);
    else if (plain) known.delete(define.name);
    macros.push({ ...define, ...(value !== undefined && { value }) });
  }
};

const ENUMERATOR = /^([A-Za-z_]\w*)\s*(?:=\s*(.+))?$/u;

/**
 * The enumerators of an enum body, the code from `from` to `limit`. One with an initializer has it
 * as text, and its value when the initializer can be decided; one without has the value before it
 * plus 1, and 0 when it is the first. After an initializer that cannot be decided, the values are
 * unknown until the next one that can.
 */
export const readEnumerators = (
  constants: CConstants,
  code: string,
  from: number,
  limit: number,
): CHeaderEnumerator[] => {
  const { known } = constants;
  const lookup = (name: string): bigint | undefined => known.get(name);
  const enumerators: CHeaderEnumerator[] = [];
  let next: bigint | undefined = 0n;
  for (const part of splitCommas(code, from, limit).map(collapse)) {
    const found = ENUMERATOR.exec(part);
    const name = found?.[1];
    const text = found?.[2];
    if (name === undefined) {
      if (part !== "") next = undefined;
      continue;
    }
    const value: bigint | undefined =
      text === undefined ? next : evaluateCInteger(text, lookup);
    next = value === undefined ? undefined : value + 1n;
    if (value !== undefined) known.set(name, value);
    enumerators.push({
      name,
      ...(text !== undefined && { text }),
      ...(value !== undefined && { value }),
    });
  }
  return enumerators;
};
