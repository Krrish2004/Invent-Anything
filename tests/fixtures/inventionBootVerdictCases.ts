/**
 * The shared verdict table of the two boot paths: one case per boot run that `make boot` on its
 * own and `ia invention-boot` must judge the same. A case gives the serial output, the expect
 * text and how the kernel ends; the QEMU status follows from the ending and the failure follows
 * from all three. A case with a `frame` fails on the frame rule, which only a frame file answers,
 * so the domain tests take the cases without a frame.
 */
export interface BootVerdictCase {
  readonly title: string;
  /** The serial output of the kernel: printable ASCII, tab, CR and LF only. */
  readonly serial: string;
  /** The text of the expect file. */
  readonly expect: string;
  /** How the kernel ends: a qemu_exit code, "return" (kmain returns) or "reset" (a triple fault). */
  readonly ending: number | "return" | "reset";
  /** QEMU's exit status for that ending. */
  readonly status: number;
  /** The frame the serial output asks for, when no frame file exists for it. */
  readonly frame?: string;
  /** null when the boot passes; else what follows `FAIL boot <name>: ` on the last line, as far as both paths agree. `<expect>` stands for the expect path. */
  readonly failure: string | null;
}

export const BOOT_VERDICT_CASES: readonly BootVerdictCase[] = [
  {
    title: "one line passes",
    serial: "kernel ok\n",
    expect: "kernel ok\n",
    ending: 0,
    status: 1,
    failure: null,
  },
  {
    title: "a wanted line inside a longer serial line, with extra serial lines",
    serial: "[0.1] boot\nnoise\nx kernel ok y\n",
    expect: "kernel ok\n",
    ending: 0,
    status: 1,
    failure: null,
  },
  {
    title:
      "an expect file with CR LF ends, blank lines and a line of spaces and tabs",
    serial: "boot ok\nnoise\nkernel ok\n",
    expect: "boot ok\r\n\r\n \t \r\nkernel ok\r\n",
    ending: 0,
    status: 1,
    failure: null,
  },
  {
    title: "serial lines that end in CR LF",
    serial: "a\r\nb\r\n",
    expect: "a\nb\n",
    ending: 0,
    status: 1,
    failure: null,
  },
  {
    title: "the first missing line is named",
    serial: "kernel ok\n",
    expect: "kernel ok\nnever printed\n",
    ending: 0,
    status: 1,
    failure: "missing line: never printed",
  },
  {
    title: "one serial line satisfies one wanted line only",
    serial: "kernel ok\n",
    expect: "kernel ok\nkernel ok\n",
    ending: 0,
    status: 1,
    failure: "missing line: kernel ok",
  },
  {
    title: "wrong order",
    serial: "one\ntwo\n",
    expect: "two\none\n",
    ending: 0,
    status: 1,
    failure: "missing line: one",
  },
  {
    title: "a wanted line with leading spaces is taken as written",
    serial: "kernel ok\n",
    expect: "  kernel ok\n",
    ending: 0,
    status: 1,
    failure: "missing line:   kernel ok",
  },
  {
    title: "an expect file of blank lines only",
    serial: "kernel ok\n",
    expect: "\n \t \n",
    ending: 0,
    status: 1,
    failure: "<expect> has no expected line",
  },
  {
    title: "an empty expect file",
    serial: "kernel ok\n",
    expect: "",
    ending: 0,
    status: 1,
    failure: "<expect> has no expected line",
  },
  {
    title: "qemu_exit(1) with every line there",
    serial: "kernel ok\n",
    expect: "kernel ok\n",
    ending: 1,
    status: 3,
    failure: "QEMU exit status 3 (the kernel called qemu_exit(1))",
  },
  {
    title: "qemu_exit(200)",
    serial: "kernel ok\n",
    expect: "kernel ok\n",
    ending: 200,
    status: 253,
    failure:
      "QEMU exit status 253 (the kernel called qemu_exit with a code of 126 or more)",
  },
  {
    title: "kmain returns",
    serial: "kernel ok\n",
    expect: "kernel ok\n",
    ending: "return",
    status: 255,
    failure: "QEMU exit status 255 (kmain returned)",
  },
  {
    title: "a reset",
    serial: "kernel ok\n",
    expect: "kernel ok\n",
    ending: "reset",
    status: 0,
    failure:
      "QEMU exit status 0 (the machine reset or shut down without qemu_exit, often a triple fault)",
  },
  {
    title:
      "a FRAME shot line with no frame file while status and lines are right",
    serial: "kernel ok\nFRAME shot\n",
    expect: "kernel ok\n",
    ending: 0,
    status: 1,
    frame: "shot",
    failure:
      "frame shot was requested, but no frame file gives its expectation",
  },
];

/** The failure text of a case with the expect path filled in, or null. */
export const verdictFailure = (
  testCase: BootVerdictCase,
  expectPath: string,
): string | null =>
  testCase.failure === null
    ? null
    : testCase.failure.replace("<expect>", () => expectPath);
