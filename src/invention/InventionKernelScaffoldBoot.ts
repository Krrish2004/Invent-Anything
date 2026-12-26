import { BOOT_CONTROLLED_OPTIONS } from "../domain/invention/inventionBootArgs.js";
import {
  KERNEL_HARNESS_INPUTS,
  KERNEL_HARNESS_RULES,
  KERNEL_HARNESS_STEP,
} from "./InventionKernelScaffoldHarness.js";

/**
 * The awk program of QEMU_ARGS. It reads a per-test argument file (tests/boot_<name>.qemu) by the
 * rules of parseBootArgs in src/domain/invention/inventionBootArgs.ts: a line is trimmed of spaces,
 * tabs and CR, an empty line and a line that starts with the hash sign are skipped, and every other
 * line is one argument, taken as written. It prints the arguments, one per line, and exits 0; or it
 * prints every refused line as `<file>: line <N>: <reason>` and exits 1. The names an option may not
 * have come in through the awk variable `controlled`, so the list is written once (BOOT_CONTROLLED).
 * As in every awk program kept in a make variable, a dollar sign is doubled, and there is no single
 * quote, no gawk extension and no hash sign: make would start a comment there, so "\43" stands for it.
 */
const QEMU_ARGS_AWK = [
  `BEGIN { n = split(controlled, names, " "); for (i = 1; i <= n; i++) own["-" names[i]] = 1 }`,
  `{ sub(/^[ \\t\\r]+/, ""); sub(/[ \\t\\r]+$$/, "") }`,
  `$$0 == "" || index($$0, "\\43") == 1 { next }`,
  `{ why = ""; cut = match($$0, /[ \\t\\r]/); word = cut ? substr($$0, 1, cut - 1) : $$0;`,
  `key = index(word, "--") == 1 ? substr(word, 2) : word; sub(/=.*/, "", key); held = "," $$0 ",";`,
  `if (index($$0, "-") != 1) { if (index(held, ",stdio,") == 1 || index(held, ",mon:stdio,") == 1 || index(held, ",backend=stdio,")) { why = "\\"" $$0 "\\" uses stdio, which the boot run keeps for the serial port" } }`,
  `else if (key in own) { why = word " is set by the boot run itself: remove it, and its value if it has one" }`,
  `else if (cut) { why = "one argument per line: put what follows " word " on the next line, unquoted" }`,
  `if (why == "") { arg[++a] = $$0 } else { bad[++b] = FILENAME ": line " NR ": " why } }`,
  `END { if (b) { for (i = 1; i <= b; i++) print bad[i]; exit 1 } for (i = 1; i <= a; i++) print arg[i] }`,
].join(" ");

/** Step 1: the expect file must exist; then the run folder, which the trap removes at the end. */
const START_STEP = `\t@set -e; $(SHOW_ERRORS); \\
\ttest -f $(EXPECT) || { echo "FAIL boot $(BOOT_NAME): missing $(EXPECT)" >&2; exit 1; }; \\
\tmkdir -p build; run=$$(mktemp -d build/run.XXXXXX); trap 'rm -rf $$run' EXIT; trap 'exit 1' INT TERM HUP;`;

/**
 * Step 2: the arguments of the .qemu file become the positional parameters of the shell, before
 * anything is built. They are read back from a file, not from a pipe (that loop would run in a
 * subshell and lose them), and reach QEMU only as "$@": no text of the file becomes recipe text.
 */
const ARGUMENTS_STEP = `\tset --; if [ -f $(BOOT_ARGS) ]; then \\
\t\t$(QEMU_ARGS) $(BOOT_ARGS) >$$run/args.txt || { \\
\t\t\tshow_errors <$$run/args.txt; first=$$(head -c 1500 $$run/args.txt | head -n 1); \\
\t\t\t[ -n "$$first" ] || first="$(BOOT_ARGS) could not be checked"; \\
\t\t\tprintf '%s\\n' "FAIL boot $(BOOT_NAME): $$first" >&2; exit 1; \\
\t\t}; \\
\t\twhile IFS= read -r arg; do set -- "$$@" "$$arg"; done <$$run/args.txt; \\
\tfi;`;

/** Step 3: the kernel image, built by the kernel target into the run folder. */
const KERNEL_STEP = `\t$(MAKE) --no-print-directory kernel KERNEL=$$run/kernel.elf;`;

/**
 * Step 4: the host tool of this boot test. It is compiled into the run folder and then renamed into
 * build/tools/, so a copy that is still running is never written over. It runs from the workspace
 * root with no argument and no input, and what it prints shows only when it fails.
 */
const TOOL_STEP = `\tif [ -f $(BOOT_TOOL) ]; then \\
\t\t$(CC) $(CFLAGS) $(BOOT_TOOL) -o $$run/tool 2>$$run/tool.err || { \\
\t\t\tshow_errors <$$run/tool.err; echo "FAIL boot $(BOOT_NAME): $(BOOT_TOOL) does not compile" >&2; exit 1; \\
\t\t}; \\
\t\tmkdir -p build/tools; mv $$run/tool build/tools/$(BOOT_NAME); \\
\t\ttool=0; timeout -k 2 $(BOOT_TIMEOUT) build/tools/$(BOOT_NAME) </dev/null >$$run/tool.out 2>&1 || tool=$$?; \\
\t\tif [ $$tool -ne 0 ]; then \\
\t\t\tshow_errors <$$run/tool.out; \\
\t\t\techo "FAIL boot $(BOOT_NAME): build/tools/$(BOOT_NAME) ended with status $$tool" >&2; exit 1; \\
\t\tfi; \\
\tfi;`;

/** Step 6: QEMU, with its fixed arguments first and the arguments of step 2 after them. */
const QEMU_STEP = `\tstatus=0; timeout -k 2 $(BOOT_TIMEOUT) $(QEMU) -kernel $$run/kernel.elf -serial file:$$run/serial.txt "$$@" \\
\t\t</dev/null >$$run/qemu.out 2>&1 || status=$$?; \\
\ttouch $$run/serial.txt;`;

/**
 * Step 7: the verdict. A frame request comes first, whatever the status: this path takes no
 * picture, so a kernel that asks for one fails (it may also wait for an answer until the time
 * limit). Then the exit status, then the expect file. A failure prints its context and, last, one
 * FAIL line; every text that comes from a file is kept in a quoted shell variable.
 */
const VERDICT_STEP = `\tasked=$$($(FRAME_ASKED) $$run/serial.txt) || true; \\
\tif [ -n "$$asked" ]; then \\
\t\treason="$$asked was requested, but no frame file gives its expectation (tests/boot_$(BOOT_NAME).frame, or tests/boot_$(BOOT_NAME).<frame>.frame for another frame)"; \\
\telif [ $$status -ne 1 ]; then \\
\t\treason="QEMU exit status $$status (1: qemu_exit(0); 2n+1: qemu_exit(n), use n from 1 to 61; 253: a code of 126 or more; 255: kmain returned; 0: reset or shutdown, often a triple fault; 124, or 137 unless qemu_exit(68): the time limit of $(BOOT_TIMEOUT) s; 127 unless qemu_exit(63): $(firstword $(QEMU)) not found)"; \\
\t\tcase $$status in 0|124|137) if [ -n "$(if $(REA_BOOT),yes)" ]; then echo "hint: run make boot$(if $(BOOT_TEST), TEST=$(BOOT_TEST)) DEBUG=1 for the CPU fault summary" >&2; fi;; esac; \\
\telse \\
\t\treason=$$($(CHECK_ORDER) $(EXPECT) $$run/serial.txt) || [ -n "$$reason" ] || reason="the expect check did not run"; \\
\tfi; \\
\tif [ -n "$$reason" ]; then \\
\t\techo "serial output (last 30 lines):" >&2; tail -n 30 $$run/serial.txt | cut -c1-200 >&2; \\
\t\tif [ -s $$run/qemu.out ]; then echo "qemu output (last 10 lines):" >&2; tail -n 10 $$run/qemu.out | cut -c1-200 >&2; fi; \\
\t\tprintf '%s\\n' "FAIL boot $(BOOT_NAME): $$reason" >&2; exit 1; \\
\tfi`;

/**
 * The boot recipe: one sh command line (dash on Ubuntu), so no comment can stand inside it. Each
 * step is a run of whole recipe lines, and the steps are joined by a space, a backslash and a
 * newline. The harness step (step 5) stands between the tool and QEMU; when it is taken it ends
 * the recipe itself, on the verdict of the harness.
 */
const BOOT_RECIPE = [
  START_STEP,
  ARGUMENTS_STEP,
  KERNEL_HARNESS_INPUTS,
  KERNEL_STEP,
  TOOL_STEP,
  KERNEL_HARNESS_STEP,
  QEMU_STEP,
  VERDICT_STEP,
].join(" \\\n");

/**
 * The boot rules of the kernel Makefile: how the real kernel or one boot test runs under QEMU and
 * gets its verdict. The own path needs only make, cc, ld, ar, awk, coreutils and QEMU; a boot test
 * with harness side files, and any boot test run with DEBUG=1, go through the boot harness whose command
 * the make variable REA_BOOT holds. They stand after the build rules
 * (InventionKernelScaffoldBuild.ts), which define KARCH, BOOT_NAME, EXPECT, SHOW_ERRORS and the
 * kernel target, and the part starts with the harness rules of InventionKernelScaffoldHarness.ts.
 * A passing run prints nothing; a failing one prints a bounded context and then its FAIL line. The
 * part starts with an empty line, ends with a newline and holds no placeholder.
 */
export const KERNEL_BOOT_RULES = `${KERNEL_HARNESS_RULES}BOOT_TIMEOUT ?= 20
QEMU = qemu-system-$(KARCH) -display none -no-reboot -device isa-debug-exit,iobase=0xf4,iosize=0x04 -m 128M -nic none
BOOT_NAMES := $(sort $(patsubst tests/boot_%.c,%,$(wildcard tests/boot_*.c)))
# Side files of this boot test: extra QEMU arguments, and a host program that runs before QEMU.
BOOT_ARGS := tests/boot_$(BOOT_NAME).qemu
BOOT_TOOL := tools/$(BOOT_NAME).c
# What the boot run sets itself: an option of a .qemu file may not have one of these names.
BOOT_CONTROLLED = ${BOOT_CONTROLLED_OPTIONS.join(" ")}
# Prints the arguments of a .qemu file, one per line; or prints every refused line and exits 1.
QEMU_ARGS = LC_ALL=C awk -v controlled="$(BOOT_CONTROLLED)" '${QEMU_ARGS_AWK}'
# Prints nothing when every wanted line is found in order; else prints the reason and exits 1.
CHECK_ORDER = LC_ALL=C awk 'FILENAME == ARGV[1] { sub(/\\r$$/, ""); if ($$0 ~ /[^ \\t]/) want[++n] = $$0; next } { if (i < n && index($$0, want[i+1])) i++ } END { if (n == 0) { print ARGV[1] " has no expected line"; exit 1 } else if (i < n) { print "missing line: " want[i+1]; exit 1 } }'
# Prints the word frame and the rest of the first serial line that is FRAME or starts with FRAME and a space; (no name) stands for an empty rest.
FRAME_ASKED = LC_ALL=C awk '{ sub(/\\r$$/, "") } $$0 == "FRAME" || index($$0, "FRAME ") == 1 { name = substr($$0, 7, 64); print "frame " (name == "" ? "(no name)" : name); exit }'

.PHONY: boot boot-all qemu-args

boot:
${BOOT_RECIPE}

boot-all:
\t@set -e; for n in $(BOOT_NAMES); do \\
\t\techo "== boot $$n"; $(MAKE) --no-print-directory boot TEST=$$n; \\
\tdone; \\
\tif [ -f src/kmain.c ]; then echo "== boot kernel"; $(MAKE) --no-print-directory boot TEST=; fi

qemu-args:
\t@printf '%s\\n' $(QEMU)
`;
