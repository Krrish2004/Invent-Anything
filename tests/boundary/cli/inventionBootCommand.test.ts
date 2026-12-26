import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  registerInventionBootCommand,
  runBoot,
} from "../../../src/cli/inventionBootCommand.js";
import type { BootOptions } from "../../../src/cli/inventionBootCommandSetup.js";
import { KERNEL_SCAFFOLD_FILES } from "../../../src/invention/InventionKernelScaffold.js";
import { fakeQemuSite } from "../../fixtures/inventionBootFakeQemu.js";
import { haveKernelTools } from "../../fixtures/inventionKernelFixture.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const RED = { width: 4, height: 2, color: "ff0000" };
const IS_RED = "size 4 2\nrect 0 0 4 2 ff0000\n";
const RESET_LOG = "CPU Reset (CPU 0)\n";
const FAULT_LOG =
  "check_exception old: 0xffffffff new 0xe\n     0: v=0e e=0002 i=0 cpl=0 IP=0008:00100123 pc=00100123 SP=0010:00104ff0 CR2=00000000\n";
const PAGE_FAULT =
  "fault: exception 0x0e (page fault) at EIP 0x00100123, error code 0x0002, CR2 0x00000000";
/** The last line of a run that ends with `qemu_exit(1)` under the default name. */
const FAIL_STATUS =
  "FAIL boot kernel: QEMU exit status 3 (the kernel called qemu_exit(1))";
const TWO_LINES_OK =
  "boot ok: 2 expect lines matched in order, QEMU exit status 1";

describe("runBoot with a fake emulator", () => {
  it("passes when the serial lines appear in order and the emulator exits with the success status", async () => {
    const steps = [{ print: "hello" }, { print: "kernel ok" }, { exit: 1 }];
    const { file, options } = await fakeQemuSite(steps);
    const expect_ = await file("boot.expect", "hello\nkernel ok\n");
    expect(await runBoot(options({ expect: expect_ }))).toEqual({
      text: TWO_LINES_OK,
      ok: true,
    });
  });

  it("captures a requested frame, checks it, and lets the kernel go on", async () => {
    const { dir, file, options } = await fakeQemuSite([
      { print: "start" },
      { draw: RED },
      { frame: "shot" },
      { print: "after the frame" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "start\nafter the frame\n");
    const frame = [`shot=${await file("shot.frame", IS_RED)}`];
    expect(await runBoot(options({ expect: expect_, frame }))).toEqual({
      text: `${TWO_LINES_OK}, 1 frame ok`,
      ok: true,
    });
    // The picture of a frame that passed is not kept.
    expect(existsSync(join(dir, "work", "shot.ppm"))).toBe(false);
  });

  it("passes on frames alone when no expect file is given", async () => {
    const { file, options } = await fakeQemuSite([
      { draw: RED },
      { frame: "shot" },
      { exit: 1 },
    ]);
    const frame = [`shot=${await file("shot.frame", IS_RED)}`];
    expect(await runBoot(options({ frame }))).toEqual({
      text: "boot ok: no expect file, QEMU exit status 1, 1 frame ok",
      ok: true,
    });
  });

  it("passes with another success status when told so", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "done" },
      { exit: 5 },
    ]);
    const expect_ = await file("boot.expect", "done\n");
    const run = await runBoot(options({ expect: expect_, successStatus: 5 }));
    expect(run).toEqual({
      text: "boot ok: 1 expect line matched in order, QEMU exit status 5",
      ok: true,
    });
  });

  it("gives the emulator the arguments of the argument file, after its own", async () => {
    const { file, options } = await fakeQemuSite([{ argv: true }, { exit: 1 }]);
    // The emulator prints END after its last argument, so this holds whatever the fixed ones are.
    const expect_ = await file("boot.expect", "-m 64 END\n");
    const argsFile = await file("boot.qemu", "# more memory\n-m\n64\n");
    const run = await runBoot(options({ expect: expect_, argsFile }));
    expect(run).toEqual({
      text: "boot ok: 1 expect line matched in order, QEMU exit status 1",
      ok: true,
    });
  });

  it("removes the debug log after a pass", async () => {
    const steps = [{ log: RESET_LOG }, { print: "up" }, { exit: 1 }];
    const { dir, file, options } = await fakeQemuSite(steps);
    const expect_ = await file("boot.expect", "up\n");
    const run = await runBoot(options({ expect: expect_, debugLog: true }));
    expect(run.ok).toBe(true);
    expect(existsSync(join(dir, "work", "qemu.log"))).toBe(false);
  });
});

describe("runBoot device oracles and retained evidence", () => {
  it("fails guest errors and missing trace events, and keeps the evidence", async () => {
    const guestError = "Invalid read at addr 0xFED40030";
    const { dir, file, options } = await fakeQemuSite([
      { print: "kernel ok" },
      { log: `device_ready\n${guestError}\n` },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const trace = await file("boot.trace", "device_ready\ndevice_ready\n");
    const keepDir = join(dir, "retained");
    const result = await runBoot(options({ expect: expect_, trace, keepDir }));
    expect(result.ok).toBe(false);
    expect(result.text.split("\n").at(-1)).toBe(
      `FAIL boot kernel: QEMU reported a guest error: ${guestError}; trace event device_ready (number 2 in ${trace}) did not occur after device_ready`,
    );
    expect(await readFile(join(keepDir, "report.txt"), "utf8")).toBe(
      `${result.text}\n`,
    );
    expect(await readFile(join(keepDir, "serial.txt"), "utf8")).toBe(
      "kernel ok\n",
    );
    expect(await readFile(join(keepDir, "qemu.log"), "utf8")).toContain(
      guestError,
    );
    expect(existsSync(join(dir, "work", "qemu.log"))).toBe(false);
  });
});

describe("runBoot failures with a fake emulator", () => {
  it("reports a wrong exit status with the serial output, and the reason on one last FAIL line", async () => {
    const { dir, file, options } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    expect(await runBoot(options({ expect: expect_ }))).toEqual({
      text: [
        `fault: kept in ${join(dir, "work")}: report.txt, serial.txt`,
        "serial output:",
        "kernel ok",
        FAIL_STATUS,
      ].join("\n"),
      ok: false,
    });
  });

  it("names the first expect line that is missing", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "one" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "one\ntwo\n");
    const run = await runBoot(options({ expect: expect_ }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n").at(-1)).toBe(
      "FAIL boot kernel: missing line: two",
    );
  });

  it("reports each failed check of a frame, with the expectation file and line, and keeps its picture", async () => {
    const { dir, file, options } = await fakeQemuSite([
      { draw: RED },
      { frame: "shot" },
      { exit: 3 },
    ]);
    const path = await file("shot.frame", "size 4 2\npixel 0 0 00ff00\n");
    const reason = `${path}:2: pixel 0 0 expected 00ff00 but the frame has ff0000`;
    const work = join(dir, "work");
    const artifact = `frame shot: see ${join(work, "shot.png")} (the picture) and ${join(work, "shot.txt")} (what it shows and where it differs)`;
    expect(await runBoot(options({ frame: [`shot=${path}`] }))).toEqual({
      text: [
        `fault: kept in ${work}: report.txt, serial.txt, shot.ppm, shot.png, shot.txt`,
        "serial output:",
        "FRAME shot",
        `FAIL boot kernel: QEMU exit status 3 (the kernel called qemu_exit(1)); ${reason}; ${artifact}`,
      ].join("\n"),
      ok: false,
    });
    expect(existsSync(join(dir, "work", "shot.ppm"))).toBe(true);
  });

  it("fails a frame the emulator could not dump, with what its monitor said", async () => {
    const { file, options } = await fakeQemuSite([
      { frame: "shot" },
      { exit: 1 },
    ]);
    const frame = [`shot=${await file("shot.frame", IS_RED)}`];
    const run = await runBoot(options({ frame }));
    expect(run.ok).toBe(false);
    expect(run.text).toContain("frame shot: QEMU wrote no screendump to ");
    expect(run.text).toContain("; the monitor said: Error: nothing to dump");
  });

  it("fails when a frame named by --frame is never requested", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "no frame" },
      { exit: 1 },
    ]);
    const frame = [`shot=${await file("shot.frame", IS_RED)}`];
    const run = await runBoot(options({ frame }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n").at(-1)).toBe(
      'FAIL boot kernel: frame shot was never requested: the kernel did not print the line "FRAME shot"',
    );
  });

  it("stops an emulator that never exits at the time limit", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "stuck" },
      { hang: true },
    ]);
    const expect_ = await file("boot.expect", "stuck\n");
    const started = Date.now();
    const run = await runBoot(options({ expect: expect_, timeoutMs: 1500 }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n").at(-1)).toBe(
      "FAIL boot kernel: timed out: QEMU was still running at the time limit (the kernel had not called qemu_exit)",
    );
    expect(run.text).toContain("info registers names no instruction pointer");
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("reports why the harness stopped the emulator, not the signal it used", async () => {
    const { file, options } = await fakeQemuSite([
      { flood: 1_048_577 },
      { hang: true },
    ]);
    const expect_ = await file("boot.expect", "never printed\n");
    const started = Date.now();
    const run = await runBoot(options({ expect: expect_ }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n").at(-1)).toBe(
      "FAIL boot kernel: the kernel printed more than 1048576 characters of serial output, so QEMU was stopped; missing line: never printed",
    );
    expect(run.text).not.toContain("SIGKILL");
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it("adds the fault summary of the debug log and what the emulator printed on stderr", async () => {
    const said = "qemu-fake: something about the machine";
    const { dir, file, options } = await fakeQemuSite([
      { stderr: said },
      { log: FAULT_LOG },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "never printed\n");
    const run = await runBoot(options({ expect: expect_, debugLog: true }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n")).toEqual([
      PAGE_FAULT,
      `fault: ${said}`,
      `fault: kept in ${join(dir, "work")}: report.txt, serial.txt, qemu.log`,
      "serial output: none",
      "FAIL boot kernel: QEMU exit status 3 (the kernel called qemu_exit(1)); missing line: never printed",
    ]);
    expect(existsSync(join(dir, "work", "qemu.log"))).toBe(true);
  });

  it("carries the name of the boot test in its last line", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const run = await runBoot(options({ expect: expect_, name: "gpu_boot" }));
    expect(run.ok).toBe(false);
    expect(run.text.split("\n").at(-1)).toBe(
      "FAIL boot gpu_boot: QEMU exit status 3 (the kernel called qemu_exit(1))",
    );
  });
});

describe("runBoot before the emulator starts", () => {
  it("refuses a kernel image the multiboot check refuses, and does not start the emulator", async () => {
    const { dir, kernel, file, options } = await fakeQemuSite([]);
    await writeFile(kernel, "not a kernel image");
    const expect_ = await file("boot.expect", "ok\n");
    const qemu = join(dir, "missing-qemu");
    const run = await runBoot(options({ expect: expect_, qemu }));
    expect(run.ok).toBe(false);
    expect(run.text).toContain(
      `FAIL boot kernel: ${kernel}: The kernel image is not an ELF file`,
    );
    expect(run.text).not.toContain("cannot start");
  });

  it("says so when the emulator cannot be started", async () => {
    const { dir, file, options } = await fakeQemuSite([]);
    const expect_ = await file("boot.expect", "ok\n");
    const qemu = join(dir, "missing-qemu");
    const run = await runBoot(options({ expect: expect_, qemu }));
    expect(run.ok).toBe(false);
    expect(run.text).toContain(`FAIL boot kernel: cannot start ${qemu}: `);
  });

  it("prints the lines of a refused argument file and then one FAIL line with the first", async () => {
    const { file, options } = await fakeQemuSite([]);
    const expect_ = await file("boot.expect", "ok\n");
    const argsFile = await file("boot.qemu", "-serial\nstdio\n");
    const run = await runBoot(
      options({ expect: expect_, argsFile, name: "gpu_boot" }),
    );
    expect(run.ok).toBe(false);
    const lines = run.text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(`${argsFile}: line 1: `);
    expect(lines[1]).toContain(`${argsFile}: line 2: `);
    expect(lines[2]).toBe(`FAIL boot gpu_boot: ${lines[0]}`);
  });

  it("refuses a call that would check nothing", async () => {
    const { options } = await fakeQemuSite([]);
    const run = await runBoot(options());
    expect(run.ok).toBe(false);
    expect(run.text).toMatch(/^FAIL boot kernel: give --expect or --frame: /u);
  });
});

/** Serve one `invention-boot` call in this process; `printed` is what the command wrote to stdout. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-boot", { version: "0", sync: false });
  registerInventionBootCommand(cli, pino({ level: "silent" }));
  const printed: string[] = [];
  const spy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((text) => (printed.push(String(text)), true));
  let stdout = "";
  let exitCode = 0;
  try {
    await cli.serve(["invention-boot", ...argv, "--json"], {
      env: {},
      exit: (code) => {
        exitCode = code;
      },
      stdout: (text) => {
        stdout += text;
      },
    });
  } finally {
    spy.mockRestore();
  }
  exitCode ||= Number(process.exitCode ?? 0);
  return { exitCode, stdout, printed: printed.join("") };
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention-boot command", () => {
  it("prints the boot ok line and exits 0", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const result = await serve([...paths, "--work-dir", join(dir, "work")]);
    expect(result.printed).toBe(
      "boot ok: 1 expect line matched in order, QEMU exit status 1\n",
    );
    expect(result.exitCode).toBe(0);
  });

  it("works in build/boot under the current directory when --work-dir is left out", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const before = process.cwd();
    process.chdir(dir);
    try {
      const result = await serve(paths);
      expect(result.exitCode).toBe(0);
    } finally {
      process.chdir(before);
    }
    expect(existsSync(join(dir, "build", "boot"))).toBe(true);
  });

  it("prints the report and exits 1 when the boot fails", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const result = await serve([...paths, "--work-dir", join(dir, "work")]);
    expect(result.printed).toBe(
      `fault: kept in ${join(dir, "work")}: report.txt, serial.txt\nserial output:\nkernel ok\n${FAIL_STATUS}\n`,
    );
    expect(result.exitCode).toBe(1);
  });

  it("takes --frame more than once, a success status, a time limit and --debug-log", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { draw: RED },
      { frame: "one" },
      { frame: "two" },
      { exit: 5 },
    ]);
    const path = await file("red.frame", IS_RED);
    const paths = ["--kernel", kernel, "--qemu", qemu];
    const frames = ["--frame", `one=${path}`, "--frame", `two=${path}`];
    const limits = ["--success-status", "5", "--timeout-ms", "15000"];
    const rest = ["--debug-log", "--work-dir", join(dir, "work")];
    const result = await serve([...paths, ...frames, ...limits, ...rest]);
    expect(result.printed).toBe(
      "boot ok: no expect file, QEMU exit status 5, 2 frames ok\n",
    );
    expect(result.exitCode).toBe(0);
  });

  it("prints a refused frame option as one FAIL boot line and exits 1", async () => {
    const { qemu, kernel } = await fakeQemuSite([]);
    const paths = ["--kernel", kernel, "--qemu", qemu];
    const result = await serve([...paths, "--frame", "shot"]);
    expect(result.printed).toMatch(
      /^FAIL boot kernel: --frame "shot" must be <name>=<file>, .*\n$/u,
    );
    expect(result.exitCode).toBe(1);
  });

  it("refuses a call without --kernel, and a time limit that is not a decimal number", async () => {
    const { kernel, file } = await fakeQemuSite([]);
    const expect_ = await file("boot.expect", "ok\n");
    const unnamed = await serve(["--expect", expect_]);
    expect(unnamed.exitCode).not.toBe(0);
    expect(unnamed.printed).toBe("FAIL boot kernel: give --kernel <image>\n");
    const paths = ["--kernel", kernel, "--expect", expect_];
    const hex = await serve([...paths, "--timeout-ms", "0x10"]);
    expect(hex.stdout).toContain("VALIDATION_ERROR");
    expect(hex.printed).toBe("");
  });
});

describe("invention-boot extended options", () => {
  it("lists the selected emulator's trace names without a kernel", async () => {
    const { qemu } = await fakeQemuSite([]);
    await writeFile(
      qemu,
      `#!${process.execPath}\nconsole.log("other_event\\ndevice_ready\\ndevice_flush");\n`,
    );
    expect(
      await serve(["--qemu", qemu, "--list-trace", "device_"]),
    ).toMatchObject({
      printed: "device_flush\ndevice_ready\n",
      exitCode: 0,
    });
  });

  it("runs the sweep variants through the boot command", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const sweep = await file("boot.sweep", "smp 1 2\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const result = await serve([
      ...paths,
      "--sweep",
      sweep,
      "--work-dir",
      join(dir, "work"),
    ]);
    expect(result.printed).toBe("sweep ok: 2 variants\n");
    expect(result.exitCode).toBe(0);
  });

  it("fails when exit-line mode receives only QEMU's success status", async () => {
    const { file, options } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 1 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const result = await runBoot(options({ expect: expect_, exitLine: true }));
    expect(result.ok).toBe(false);
    expect(result.text.split("\n").at(-1)).toBe(
      "FAIL boot kernel: the guest did not print an EXIT line",
    );
  });
});

describe("invention-boot command: the name of the boot test", () => {
  it("takes --name and prints it in the FAIL boot line", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const result = await serve([
      ...paths,
      "--name",
      "gpu_boot",
      "--work-dir",
      join(dir, "work"),
    ]);
    expect(result.printed).toBe(
      `fault: kept in ${join(dir, "work")}: report.txt, serial.txt\nserial output:\nkernel ok\nFAIL boot gpu_boot: QEMU exit status 3 (the kernel called qemu_exit(1))\n`,
    );
    expect(result.exitCode).toBe(1);
  });

  it("takes the default name kernel when --name is left out", async () => {
    const { dir, qemu, kernel, file } = await fakeQemuSite([
      { print: "kernel ok" },
      { exit: 3 },
    ]);
    const expect_ = await file("boot.expect", "kernel ok\n");
    const paths = ["--kernel", kernel, "--qemu", qemu, "--expect", expect_];
    const result = await serve([...paths, "--work-dir", join(dir, "work")]);
    const lines = result.printed.split("\n").filter((line) => line !== "");
    expect(lines.at(-1)).toBe(FAIL_STATUS);
    expect(result.exitCode).toBe(1);
  });

  it("refuses a name that is not 1 to 64 letters, digits and underscores", async () => {
    const { kernel, file } = await fakeQemuSite([]);
    const expect_ = await file("boot.expect", "ok\n");
    for (const name of ["bad-name", "", "n".repeat(65)]) {
      const result = await serve([
        "--kernel",
        kernel,
        "--expect",
        expect_,
        "--name",
        name,
      ]);
      expect(result.stdout, name).toContain("VALIDATION_ERROR");
      expect(result.printed, name).toBe("");
      expect(result.exitCode, name).not.toBe(0);
    }
  });
});

const KCFLAGS = [
  "-m32",
  "-ffreestanding",
  "-fno-stack-protector",
  "-fno-pic",
  "-nostdlib",
  "-O2",
  "-Wall",
  "-Wextra",
  "-Werror",
  "-Iarch",
];

/** A kernel that fills the VGA text screen with blue, hides the cursor, asks for the frame `screen` and ends with qemu_exit(0). */
const KMAIN = String.raw`#include "qemu_exit.h"

static void serial_init(void) {
  outb(0x3F9, 0x00); outb(0x3FB, 0x80); outb(0x3F8, 0x03); outb(0x3F9, 0x00);
  outb(0x3FB, 0x03); outb(0x3FA, 0xC7); outb(0x3FC, 0x0B);
}

static void serial_put(const char *s) {
  for (; *s; s++) {
    while ((inb(0x3FD) & 0x20) == 0) {}
    outb(0x3F8, (unsigned char)*s);
  }
}

static void serial_wait(void) {
  while ((inb(0x3FD) & 0x01) == 0) {}
  (void)inb(0x3F8);
}

void kmain(void) {
  volatile unsigned short *text = (volatile unsigned short *)0xB8000;
  int i;
  serial_init();
  outb(0x3D4, 0x0A);
  outb(0x3D5, 0x20);
  for (i = 0; i < 80 * 25; i++) text[i] = 0x1F20;
  serial_put("kernel ok\n");
  serial_put("FRAME screen\n");
  serial_wait();
  serial_put("after the frame\n");
  qemu_exit(0);
}
`;

/** Compile and link the kernel in `dir` with the boot code of the kernel scaffold; the path of the image. */
const buildKernel = async (dir: string): Promise<string> => {
  await mkdir(join(dir, "arch"));
  for (const [path, body] of KERNEL_SCAFFOLD_FILES)
    if (path.startsWith("arch/")) await writeFile(join(dir, path), body);
  await writeFile(join(dir, "kmain.c"), KMAIN);
  const tool = (name: string, args: readonly string[]): void => {
    const done = spawnSync(name, args, { cwd: dir, encoding: "utf8" });
    expect(done.status, `${name}: ${done.stderr}`).toBe(0);
  };
  // cc is the compiler the probe of the kernel fixture tried with -m32.
  tool("cc", [...KCFLAGS, "-c", "arch/boot.S", "-o", "boot.o"]);
  tool("cc", [...KCFLAGS, "-c", "kmain.c", "-o", "kmain.o"]);
  const script = ["-m", "elf_i386", "-T", "arch/linker.ld"];
  tool("ld", [...script, "-o", "kernel.elf", "boot.o", "kmain.o"]);
  return join(dir, "kernel.elf");
};

describe.skipIf(!haveKernelTools)(
  "invention-boot with the real QEMU (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("boots a kernel, matches its serial lines and checks a frame of its text screen", async () => {
      const dir = await createTestTempDirectory("rea-boot-qemu-");
      const kernel = await buildKernel(dir);
      const lines = "kernel ok\nafter the frame\n";
      await writeFile(join(dir, "boot.expect"), lines);
      const blue = "tolerance 4\npixel 0 0 0000aa\nrect 16 16 64 32 0000aa\n";
      await writeFile(join(dir, "blue.frame"), blue);
      await writeFile(join(dir, "red.frame"), "pixel 0 0 ff0000\n");
      const options = (frame: string): BootOptions => ({
        kernel,
        name: "kernel",
        qemu: "qemu-system-i386",
        expect: join(dir, "boot.expect"),
        frame: [`screen=${join(dir, frame)}`],
        timeoutMs: 30_000,
        successStatus: 1,
        debugLog: false,
        workDir: join(dir, "work"),
      });
      const right = await runBoot(options("blue.frame"));
      expect(right.text).toBe(`${TWO_LINES_OK}, 1 frame ok`);
      const wrong = await runBoot(options("red.frame"));
      expect(wrong.ok).toBe(false);
      expect(wrong.text).toContain(
        "red.frame:1: pixel 0 0 expected ff0000 but the frame has ",
      );
    }, 120_000);
  },
);
