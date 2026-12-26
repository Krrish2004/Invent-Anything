import { MASK, maskLine, type Mode } from "./inventionMutantMask.js";

/**
 * Lines a mutant must never touch in kernel code. A hardware access cannot be told apart from a
 * mutation by a host test, and changing one can wedge the machine or the emulator rather than fail a test:
 * assembly files, inline `asm` statements, `volatile` memory accesses and port, MSR and MMIO helpers.
 */
const ASM = /\b(?:asm|__asm__|__asm)\b/u;
const VOLATILE = /\bvolatile\b/u;
/** Port, MSR and MMIO calls, and the frame request that blocks until the harness acknowledges it. */
const HELPER =
  /\b(?:(?:in|out)s?[bwl]|io_wait|(?:rd|wr)msr|mmio_(?:read|write)(?:8|16|32|64)|frame_request)\s*\(/u;
/** `volatile`, then type words, qualifiers and `*` only (a line break too), up to the `=`, `;`, `,`, `)` or `[` that ends a declarator. */
const DECLARATOR = /\bvolatile\b([\w\s*]*)[=;,)[]/gu;
/** The word right before that end. A `*` there instead is a cast such as `(volatile unsigned *)`, which names nothing. */
const LAST_WORD = /\b([A-Za-z_]\w*)\s*$/u;
/** `#define NAME` whose replacement holds `volatile`, on its row or on a `\` continuation row: every use of NAME is a device access. */
const VOLATILE_MACRO =
  /^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(?:\\\r?\n|[^\n])*?\bvolatile\b/gmu;
const WORD = /\b[A-Za-z_]\w*/gu;
/** Words that end a type and so are never a declared name; neither is a type name ending in `_t`. */
const TYPE_WORDS = new Set(
  (
    "unsigned signed int char short long float double bool _Bool void " +
    "const static extern register restrict inline struct union enum"
  ).split(" "),
);

/** Assembly source is never mutated. */
export const isAssemblyFile = (file: string | undefined): boolean =>
  file !== undefined && /\.[sS]$/u.test(file);

/** A C file with its comments and strings blanked, so that only code is read. */
const codeOf = (text: string): string => {
  let mode: Mode = "code";
  return text
    .split("\n")
    .map((row) => {
      const scanned = maskLine(row, mode);
      mode = scanned.mode;
      return scanned.masked.replaceAll(MASK, " ");
    })
    .join("\n");
};

/**
 * The variables, fields and parameters a C file declares `volatile`, one name per use of the keyword, and
 * the macros it defines with `volatile` in their replacement (`#define REG32(a) (*(volatile uint32_t *)(a))`).
 */
const volatileNames = (text: string): Set<string> => {
  const names = new Set<string>();
  for (const found of codeOf(text).matchAll(DECLARATOR)) {
    const name = LAST_WORD.exec(found[1] ?? "")?.[1];
    if (name !== undefined && !TYPE_WORDS.has(name) && !name.endsWith("_t"))
      names.add(name);
  }
  // `codeOf` blanks a row from its `#` on, so macros are read from the raw text.
  for (const found of text.matchAll(VOLATILE_MACRO)) {
    const macro = found[1];
    if (macro !== undefined) names.add(macro);
  }
  return names;
};

/**
 * A stateful line filter for one C file, given its whole text once: true for a line to leave alone. It is
 * asked about every line in order, each with comments and strings masked. An inline `asm` statement may
 * span lines, so once one starts every line is skipped up to the one that ends it with `;`. A line is also
 * skipped when it holds `volatile`, calls a hardware helper, or uses as a whole word a name the file
 * declares `volatile` or defines as a macro that holds `volatile`, wherever in the file that is.
 */
export const hardwareLineSkipper = (
  text: string,
): ((line: string) => boolean) => {
  const names = volatileNames(text);
  let inAsm = false;
  return (line) => {
    if (inAsm || ASM.test(line)) {
      inAsm = !line.includes(";");
      return true;
    }
    return (
      VOLATILE.test(line) ||
      HELPER.test(line) ||
      (line.match(WORD) ?? []).some((word) => names.has(word))
    );
  };
};
