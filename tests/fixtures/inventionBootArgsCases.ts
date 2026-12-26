/**
 * The shared table of argument cases of `tests/boot_<name>.qemu` files: the text of the file, the
 * arguments `parseBootArgs` gives when no line is refused, and the refused lines as
 * `line N: <reason>`, in file order (empty when the file is accepted). The domain test of
 * `parseBootArgs` runs every case, and the awk program of the Makefile (`QEMU_ARGS` in
 * `src/invention/InventionKernelScaffoldBoot.ts`) is run alone against the same texts. The cases
 * use only the space, the tab and CR as blank characters, and none holds a NUL byte: only the
 * harness can refuse that one, so its case stays in the domain test.
 */

/** One argument file case: its text, its arguments when accepted, its refused lines. */
export interface BootArgsCase {
  readonly title: string;
  /** The text of a .qemu file. */
  readonly text: string;
  /** The arguments, in order, when no line is refused; else null. */
  readonly args: readonly string[] | null;
  /** The refused lines as `line N: <reason>`, in file order; empty when the file is accepted. */
  readonly refused: readonly string[];
}

export const BOOT_ARGS_CASES: readonly BootArgsCase[] = [
  {
    title: "reads one argument per line and skips comment and blank lines",
    text: "# a GPU\n-device\nvirtio-gpu-pci\n\n  # RAM\n-m\n64\n",
    args: ["-device", "virtio-gpu-pci", "-m", "64"],
    refused: [],
  },
  {
    title: "trims spaces, tabs and CR of every line",
    text: "  -m\t\r\n 64 \r\n",
    args: ["-m", "64"],
    refused: [],
  },
  {
    title: "takes a value with spaces as written, with no shell expansion",
    text: "-append\nconsole=ttyS0 fast, 115200 $HOME\n",
    args: ["-append", "console=ttyS0 fast, 115200 $HOME"],
    refused: [],
  },
  {
    title: "takes an empty file and a file of comments as no arguments",
    text: "\n# only a comment\n\n",
    args: [],
    refused: [],
  },
  {
    title: "refuses an option the boot run sets itself, with its line",
    text: "-kernel\n",
    args: null,
    refused: [
      "line 1: -kernel is set by the boot run itself: remove it, and its value if it has one",
    ],
  },
  {
    title: "refuses the two-dash spelling of a controlled option too",
    text: "--serial\nx\n",
    args: null,
    refused: [
      "line 1: --serial is set by the boot run itself: remove it, and its value if it has one",
    ],
  },
  {
    title: "refuses a controlled option that holds its value on the same line",
    text: "-serial x\n",
    args: null,
    refused: [
      "line 1: -serial is set by the boot run itself: remove it, and its value if it has one",
    ],
  },
  {
    title: "keeps QEMU trace output under harness control",
    text: "-trace\nfile=other.log\n--trace=file=other.log\n",
    args: null,
    refused: [
      "line 1: -trace is set by the boot run itself: remove it, and its value if it has one",
      "line 3: --trace=file=other.log is set by the boot run itself: remove it, and its value if it has one",
    ],
  },
  {
    title: "refuses an option with its value on the same line",
    text: "-m 64\n",
    args: null,
    refused: [
      "line 1: one argument per line: put what follows -m on the next line, unquoted",
    ],
  },
  {
    title: "refuses a character device on stdio, quoting the line",
    text: "-chardev\nstdio,id=c0,signal=off\n",
    args: null,
    refused: [
      'line 2: "stdio,id=c0,signal=off" uses stdio, which the boot run keeps for the serial port',
    ],
  },
  {
    title:
      "reports every refused line at once, counting every line of the file",
    text: "# comment\n-serial\n\nstdio\n-m 64\n",
    args: null,
    refused: [
      "line 2: -serial is set by the boot run itself: remove it, and its value if it has one",
      'line 4: "stdio" uses stdio, which the boot run keeps for the serial port',
      "line 5: one argument per line: put what follows -m on the next line, unquoted",
    ],
  },
  {
    title: "keeps real options the boot run does not control",
    text: "-M\nq35\n-smp\n2\n-snapshot\n-vga\nnone\n-no-reboot\n",
    args: ["-M", "q35", "-smp", "2", "-snapshot", "-vga", "none", "-no-reboot"],
    refused: [],
  },
  {
    title:
      "passes look-alikes of the controlled names, told apart by case and whole name",
    text: "-Display\n-Dd\nmonitors\n",
    args: ["-Display", "-Dd", "monitors"],
    refused: [],
  },
  {
    title: "passes values that only look like stdio",
    text: "-chardev\nfile,id=c0,path=stdio.log\n-name\nstdiox\n",
    args: ["-chardev", "file,id=c0,path=stdio.log", "-name", "stdiox"],
    refused: [],
  },
];
