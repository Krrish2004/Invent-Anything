import type { BootVerdictCase } from "./inventionBootVerdictCases.js";
import { COM1_SOURCE } from "./inventionKernelFixture.js";

/** The escapes of a C string literal: the quote, the backslash, and the three control characters. */
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  "\\": "\\\\",
  "\t": "\\t",
  "\r": "\\r",
  "\n": "\\n",
};

/**
 * The body of a C string literal for `text`: printable ASCII as written, tab, CR and LF as their
 * escapes, and every other character as it stands, so the literal carries the text byte for byte.
 */
export const cString = (text: string): string =>
  Array.from(text, (char) => ESCAPES[char] ?? char).join("");

/** An empty interrupt table and then an interrupt: a triple fault, which resets the machine. */
const TRIPLE_FAULT = `  static const struct {
    unsigned short limit;
    unsigned int base;
  } __attribute__((packed)) no_idt = {0, 0};
  __asm__ volatile("lidt %0; int $3" : : "m"(no_idt));
  for (;;) {}
`;

/** The statements that end a kernel the way the ending of a verdict case says. */
const endingOf = (ending: BootVerdictCase["ending"]): string => {
  if (ending === "return") return "";
  if (ending === "reset") return TRIPLE_FAULT;
  return `  qemu_exit(${ending});\n`;
};

/**
 * A kmain source that prints the serial text of a verdict case over COM1, byte for byte, and ends
 * as the case says: qemu_exit with its code, a plain return, or a triple fault.
 */
export const verdictKernel = (testCase: BootVerdictCase): string =>
  `${COM1_SOURCE}void kmain(void) {
  serial_init();
  puts_com1("${cString(testCase.serial)}");
${endingOf(testCase.ending)}}
`;
