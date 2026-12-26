import { describe, expect, it } from "vitest";

import {
  bootQemuArgs,
  parseBootArgs,
} from "../domain/invention/inventionBootArgs.js";
import {
  awkProgram,
  makeVariable,
} from "../../tests/fixtures/inventionKernelMakefileAwk.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";
import { KERNEL_HARNESS_RULES } from "./InventionKernelScaffoldHarness.js";

const RULES = KERNEL_BOOT_RULES;
const lines = RULES.split("\n");

/** The options the boot run sets itself, in the order of CONTROLLED in inventionBootArgs.ts. */
const CONTROLLED =
  "kernel serial monitor qmp display daemonize D d S s gdb pidfile nographic curses qmp-pretty mon vnc spice trace";
const SET_ITSELF =
  "is set by the boot run itself: remove it, and its value if it has one";
const ONE_PER_LINE = "one argument per line: put what follows";
const USES_STDIO = "uses stdio, which the boot run keeps for the serial port";
const NO_FRAME_FILE = "was requested, but no frame file gives its expectation";

describe("kernel boot rules text", () => {
  it("starts with one empty line, ends with one newline and holds no template placeholder", () => {
    expect(RULES.startsWith("\n")).toBe(true);
    expect(RULES.startsWith("\n\n")).toBe(false);
    expect(RULES.endsWith("\nqemu-args:\n\t@printf '%s\\n' $(QEMU)\n")).toBe(
      true,
    );
    expect(RULES).not.toContain("${");
  });

  it("boots a fixed machine of the workspace's target under a time limit", () => {
    expect(lines).toContain("BOOT_TIMEOUT ?= 20");
    const qemu = makeVariable(RULES, "QEMU");
    expect(qemu.startsWith("qemu-system-$(KARCH) -display none ")).toBe(true);
    expect(qemu.endsWith(" -m 128M -nic none")).toBe(true);
    expect(RULES).toContain("timeout -k 2 $(BOOT_TIMEOUT) $(QEMU) -kernel");
    expect(RULES).toContain('-serial file:$$run/serial.txt "$$@" \\\n');
    expect(RULES).toContain("</dev/null >$$run/qemu.out 2>&1 || status=$$?;");
    expect(RULES).not.toContain("i386");
  });

  it("starts QEMU with the fixed arguments of the boot harness, then its own", () => {
    const args = bootQemuArgs({
      kernel: "k",
      extra: [],
      monitorSocket: null,
      debugLog: null,
    });
    if (!args.ok) throw new Error(args.error);
    const fixed = args.value.slice(args.value.indexOf("-display")).join(" ");
    const wanted = `qemu-system-$(KARCH) ${fixed}`;
    expect(makeVariable(RULES, "QEMU").slice(0, wanted.length)).toBe(wanted);
  });

  it("declares its three targets phony and keeps every recipe one continued command line", () => {
    expect(lines).toContain(".PHONY: boot boot-all qemu-args");
    for (const target of ["boot", "boot-all", "qemu-args"]) {
      const start = lines.indexOf(`${target}:`);
      expect(start, target).toBeGreaterThan(-1);
      const recipe = lines.slice(start + 1, lines.indexOf("", start));
      expect(recipe.length, target).toBeGreaterThan(0);
      for (const line of recipe)
        expect(line.startsWith("\t"), `${target}: ${line}`).toBe(true);
      const continued = recipe.filter((line) => line.endsWith(" \\"));
      expect(continued, target).toEqual(recipe.slice(0, -1));
    }
    expect(RULES).toContain(
      "\t@set -e; $(SHOW_ERRORS); \\\n\ttest -f $(EXPECT) || {",
    );
  });

  it("ends every failure with a FAIL line and bounds what comes before it", () => {
    for (const reason of [
      "missing $(EXPECT)",
      "$(BOOT_TOOL) does not compile",
      "build/tools/$(BOOT_NAME) ended with status $$tool",
    ])
      expect(RULES).toContain(`echo "FAIL boot $(BOOT_NAME): ${reason}" >&2`);
    for (const reason of ["$$first", "$$reason"])
      expect(RULES).toContain(
        `printf '%s\\n' "FAIL boot $(BOOT_NAME): ${reason}" >&2; exit 1;`,
      );
    for (const shown of ["args.txt", "tool.err", "tool.out"])
      expect(RULES).toContain(`show_errors <$$run/${shown};`);
    expect(RULES).toContain("tail -n 30 $$run/serial.txt | cut -c1-200 >&2;");
    expect(RULES).toContain("tail -n 10 $$run/qemu.out | cut -c1-200 >&2;");
  });

  it("explains a bad exit status and names the QEMU program of the workspace", () => {
    expect(RULES).toContain('reason="QEMU exit status $$status (1: qemu_exit');
    expect(RULES).toContain("2n+1: qemu_exit(n), use n from 1 to 61;");
    expect(RULES).toContain("253: a code of 126 or more; 255: kmain returned;");
    expect(RULES).toContain("124, or 137 unless qemu_exit(68): the time");
    expect(RULES).toContain(
      '127 unless qemu_exit(63): $(firstword $(QEMU)) not found)";',
    );
  });

  it("checks the expect file in order, dropping one CR and skipping blank lines", () => {
    const check = makeVariable(RULES, "CHECK_ORDER");
    expect(check).toContain(
      'FILENAME == ARGV[1] { sub(/\\r$$/, ""); if ($$0 ~ /[^ \\t]/) want[++n] = $$0; next }',
    );
    expect(check).toContain('print "missing line: " want[i+1]');
    expect(check).toContain('print ARGV[1] " has no expected line"');
    expect(RULES).toContain(
      'reason=$$($(CHECK_ORDER) $(EXPECT) $$run/serial.txt) || [ -n "$$reason" ] || reason="the expect check did not run";',
    );
  });
});

describe("kernel boot rules text: arguments, host tool and frame request", () => {
  it("names the side files of a boot test and reads its arguments with one awk program", () => {
    expect(lines).toContain("BOOT_ARGS := tests/boot_$(BOOT_NAME).qemu");
    expect(lines).toContain("BOOT_TOOL := tools/$(BOOT_NAME).c");
    expect(lines).toContain(`BOOT_CONTROLLED = ${CONTROLLED}`);
    const reader = makeVariable(RULES, "QEMU_ARGS");
    const start = 'LC_ALL=C awk -v controlled="$(BOOT_CONTROLLED)" ';
    expect(reader.slice(0, start.length + 1)).toBe(`${start}'`);
    for (const sentence of [SET_ITSELF, ONE_PER_LINE, USES_STDIO])
      expect(reader, sentence).toContain(sentence);
    expect(reader).toContain('" on the next line, unquoted"');
    const asker = makeVariable(RULES, "FRAME_ASKED");
    expect(asker.startsWith("LC_ALL=C awk '{ sub(")).toBe(true);
    expect(asker).toContain(
      'print "frame " (name == "" ? "(no name)" : name); exit }',
    );
  });

  it("lists the options refused by the boot harness with one dash and with two", () => {
    const names = makeVariable(RULES, "BOOT_CONTROLLED").split(" ");
    expect(names).toHaveLength(19);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(parseBootArgs(`-${name}\n`).ok, name).toBe(false);
      expect(parseBootArgs(`--${name}\n`).ok, name).toBe(false);
    }
  });

  it("keeps its awk programs free of what make, sh and mawk cannot take", () => {
    for (const name of ["QEMU_ARGS", "CHECK_ORDER", "FRAME_ASKED"]) {
      const value = makeVariable(RULES, name);
      expect(value, name).not.toContain("#");
      expect(value.endsWith("'"), name).toBe(true);
      const quoted = value.slice(value.indexOf("'"));
      expect(quoted.replaceAll("$$", ""), name).not.toContain("$");
      const program = awkProgram(RULES, name);
      expect(program, name).not.toContain("'");
      for (const extension of ["gensub", "strtonum", "asort", "PROCINFO"])
        expect(program, `${name}: ${extension}`).not.toContain(extension);
    }
  });

  it("takes the steps of a boot in order: arguments, kernel, tool, QEMU, verdict", () => {
    const steps = [
      "\nboot:\n",
      "\tset --; if [ -f $(BOOT_ARGS) ]; then \\\n",
      "$(QEMU_ARGS) $(BOOT_ARGS) >$$run/args.txt || {",
      'while IFS= read -r arg; do set -- "$$@" "$$arg"; done <$$run/args.txt;',
      "$(MAKE) --no-print-directory kernel KERNEL=$$run/kernel.elf;",
      "\tif [ -f $(BOOT_TOOL) ]; then \\\n",
      "$(CC) $(CFLAGS) $(BOOT_TOOL) -o $$run/tool 2>$$run/tool.err || {",
      "mkdir -p build/tools; mv $$run/tool build/tools/$(BOOT_NAME);",
      "tool=0; timeout -k 2 $(BOOT_TIMEOUT) build/tools/$(BOOT_NAME) </dev/null >$$run/tool.out 2>&1 || tool=$$?;",
      "status=0; timeout -k 2 $(BOOT_TIMEOUT) $(QEMU) -kernel",
      "asked=$$($(FRAME_ASKED) $$run/serial.txt) || true;",
      '\tif [ -n "$$asked" ]; then \\\n',
      "\telif [ $$status -ne 1 ]; then \\\n",
      "\nboot-all:\n",
    ];
    const places = steps.map((step) => RULES.indexOf(step));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });

  it("fails a frame request with the name of the test in the two frame file paths", () => {
    expect(RULES).toContain(
      `reason="$$asked ${NO_FRAME_FILE} (tests/boot_$(BOOT_NAME).frame, or tests/boot_$(BOOT_NAME).<frame>.frame for another frame)";`,
    );
    expect(RULES).toContain(
      '[ -n "$$first" ] || first="$(BOOT_ARGS) could not be checked";',
    );
  });
});

describe("kernel boot rules text: the boot harness step", () => {
  it("starts with the harness rules that InventionKernelScaffoldHarness writes", () => {
    expect(RULES.startsWith(KERNEL_HARNESS_RULES)).toBe(true);
  });

  it("passes every option of the design to the harness and silences its logger", () => {
    for (const option of [
      "--kernel",
      "--qemu",
      "--name",
      "--expect",
      "--timeout-ms",
      "--work-dir",
      "--args-file",
      "--frame",
      "--trace",
      "--guest-tests",
      "--dialog",
      "--image",
      "--image-cc",
      "--sweep",
      "--keep-dir",
      "--debug-log",
    ])
      expect(RULES, option).toContain(option);
    expect(RULES).toContain("REA_LOG_LEVEL=silent $(REA_BOOT)");
    expect(RULES).toContain("--timeout-ms $$(( $(BOOT_TIMEOUT) * 1000 ))");
  });

  it("prints the three harness failure lines, the debug folder line and the hint", () => {
    for (const line of [
      "needs the boot harness and REA_BOOT is empty: ia invent writes .rea-boot.mk, or pass REA_BOOT=<command> to make",
      "FAIL boot $(BOOT_NAME): BOOT_TIMEOUT must be whole seconds for the boot harness",
      "the boot harness gave no verdict (exit status $$harness): check REA_BOOT in .rea-boot.mk",
      "debug files kept in build/debug_$(BOOT_NAME) (kernel.elf, qemu.log, pictures of failed frames)",
      "hint: run make boot$(if $(BOOT_TEST), TEST=$(BOOT_TEST)) DEBUG=1 for the CPU fault summary",
    ])
      expect(RULES, line).toContain(line);
  });

  it("ends the run on the harness verdict and never falls back to the plain path", () => {
    expect(RULES).toContain("if [ $$harness -eq 0 ]; then exit 0; fi;");
    expect(RULES).toContain(
      'REA_LOG_LEVEL=silent $(REA_BOOT) "$$@" >$$run/harness.out 2>&1 || harness=$$?;',
    );
  });

  it("stands the harness step after the kernel build and the tool, before the QEMU line", () => {
    const steps = [
      "$(MAKE) --no-print-directory kernel KERNEL=$$run/kernel.elf;",
      "mkdir -p build/tools; mv $$run/tool build/tools/$(BOOT_NAME);",
      "REA_LOG_LEVEL=silent $(REA_BOOT)",
      "status=0; timeout -k 2 $(BOOT_TIMEOUT) $(QEMU) -kernel",
      "asked=$$($(FRAME_ASKED) $$run/serial.txt) || true;",
    ];
    const places = steps.map((step) => RULES.indexOf(step));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  });
});
