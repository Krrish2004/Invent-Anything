import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseBootArgs } from "../domain/invention/inventionBootArgs.js";
import {
  awkProgram,
  haveAwk,
  runAwk,
} from "../../tests/fixtures/inventionKernelMakefileAwk.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_BOOT_RULES } from "./InventionKernelScaffoldBoot.js";

const RULES = KERNEL_BOOT_RULES;

/** The options the boot run sets itself, in the order of CONTROLLED in inventionBootArgs.ts. */
const CONTROLLED =
  "kernel serial monitor qmp display daemonize D d S s gdb pidfile nographic curses qmp-pretty mon vnc spice trace";
const SET_ITSELF =
  "is set by the boot run itself: remove it, and its value if it has one";
const ONE_PER_LINE = "one argument per line: put what follows";
const USES_STDIO = "uses stdio, which the boot run keeps for the serial port";

/** What a reader makes of a .qemu text. */
interface Reading {
  /** The arguments in order, or null when a line is refused. */
  readonly args: readonly string[] | null;
  /** The numbers of the refused lines, in file order. */
  readonly refused: readonly number[];
}

/** The line number of a refusal, written `line N: ...` or `<file>: line N: ...`. */
const refusedLine = (line: string): number =>
  Number(/(?:^|: )line (\d+): /u.exec(line)?.[1]);

const harnessReads = (text: string): Reading => {
  const parsed = parseBootArgs(text);
  return parsed.ok
    ? { args: parsed.value, refused: [] }
    : { args: null, refused: parsed.error.split("\n").map(refusedLine) };
};

const readArgs = (file: string) =>
  runAwk(awkProgram(RULES, "QEMU_ARGS"), [file], { controlled: CONTROLLED });

const makefileReads = (file: string): Reading => {
  const run = readArgs(file);
  const printed = run.stdout.split("\n").slice(0, -1);
  if (run.status === 0) return { args: printed, refused: [] };
  if (run.status !== 1) throw new Error(`awk failed: ${run.stderr}`);
  return { args: null, refused: printed.map(refusedLine) };
};

/** Texts of .qemu files; their only blank characters are the space, the tab and CR. */
const QEMU_TEXTS: readonly string[] = [
  "",
  "\n# only a comment\n\n",
  "# a GPU\n-device\nvirtio-gpu-pci\n\n  # RAM\n-m\n64\n",
  "-m\r\n64M\r\n",
  "  -m\t\r\n\t64 \r\n",
  "-append\nconsole=ttyS0 $HOME ~ * 'a b' # not a comment\n",
  "-name\nback\\slash \\n kept\n-append\nno newline at the end",
  "-M\nq35\n-device\nvirtio-gpu-pci\n-snapshot\n-name\nstudio\n",
  "-chardev\nfile,id=c0,path=stdio.log\n-name\nstdiox\n",
  "-\n--\n---serial\n-Serial\n-kernels\n",
  "--serial\nx\n",
  "-m 64\n",
  "-m\t64\n",
  "-serial x\n",
  "-debugcon\nstdio\n",
  "-chardev\nstdio,id=c0,signal=off\n",
  "-serial\nmon:stdio\n",
  "-chardev\nbackend=stdio,id=c0\n",
  "-chardev\nid=c0,backend=stdio\n",
  "-m\n64\n-s\n\n-nographic\n-debugcon\nstdio\n",
];

describe.skipIf(!haveAwk)(
  "kernel boot rules awk programs (skipped without awk on PATH)",
  () => {
    it("reads a .qemu file as the boot harness does: the same arguments, the same refused lines", async () => {
      const file = join(await createTestTempDirectory("rea-boot-awk-"), "q");
      const each = CONTROLLED.split(" ").flatMap((name) => [
        `-m\n64\n-${name}\n`,
        `--${name}\nvalue\n`,
      ]);
      for (const text of [...QEMU_TEXTS, ...each]) {
        await writeFile(file, text);
        const title = JSON.stringify(text);
        expect(makefileReads(file), title).toEqual(harnessReads(text));
      }
      expect(harnessReads(QEMU_TEXTS[2] ?? "").args).toHaveLength(4);
      expect(harnessReads(each[0] ?? "").refused).toEqual([3]);
    });

    it("prints every refused line with the file, its number and the reason, and exits 1", async () => {
      const file = join(await createTestTempDirectory("rea-boot-awk-"), "q");
      await writeFile(
        file,
        "# devices\n-m\n64\n-serial\n--display\n-m 64\n-chardev\nmon:stdio\n",
      );
      const run = readArgs(file);
      expect(run.status, run.stderr).toBe(1);
      expect(run.stdout.split("\n")).toEqual([
        `${file}: line 4: -serial ${SET_ITSELF}`,
        `${file}: line 5: --display ${SET_ITSELF}`,
        `${file}: line 6: ${ONE_PER_LINE} -m on the next line, unquoted`,
        `${file}: line 8: "mon:stdio" ${USES_STDIO}`,
        "",
      ]);
    });

    it("prints the arguments one per line, as written, and exits 0", async () => {
      const file = join(await createTestTempDirectory("rea-boot-awk-"), "q");
      const value = "a  b $HOME * 'c' \\n";
      await writeFile(
        file,
        `# a GPU\r\n\r\n  -device\r\n\tvirtio-gpu-pci \r\n-append\n${value}\n`,
      );
      const run = readArgs(file);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toBe(`-device\nvirtio-gpu-pci\n-append\n${value}\n`);
    });

    it("finds the first frame request of a serial output, and nothing that only looks like one", async () => {
      const file = join(await createTestTempDirectory("rea-boot-awk-"), "s");
      const asked = async (serial: string): Promise<string> => {
        await writeFile(file, serial);
        const run = runAwk(awkProgram(RULES, "FRAME_ASKED"), [file]);
        expect(run.status, run.stderr).toBe(0);
        return run.stdout;
      };
      expect(await asked("boot\nFRAME a\nFRAME b\n")).toBe("frame a\n");
      expect(await asked("FRAME\n")).toBe("frame (no name)\n");
      expect(await asked("FRAME \r\n")).toBe("frame (no name)\n");
      expect(await asked("FRAME a\r\n")).toBe("frame a\n");
      const long = "n".repeat(70);
      expect(await asked(`FRAME ${long}\n`)).toBe(`frame ${long.slice(6)}\n`);
      expect(await asked("FRAMES\n FRAME a\nxFRAME a\nframe a\n")).toBe("");
      expect(await asked("")).toBe("");
    });
  },
);
