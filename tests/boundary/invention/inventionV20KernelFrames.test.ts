import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  BLUE_FRAME,
  haveBootHarness,
  vgaKernel,
} from "../../fixtures/inventionKernelFramesFixture.js";
import {
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kmainSource,
  make,
  recipeErrorLines,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";
import { put } from "../../fixtures/inventionV18Cli.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);
/** A kmain that never ends: the run stops at the time limit. */
const NEVER_EXIT = "  for (;;) {}\n";
/** An empty interrupt table and then an interrupt: a triple fault, which resets the machine. */
const TRIPLE_FAULT = `  static const struct {
    unsigned short limit;
    unsigned int base;
  } __attribute__((packed)) no_idt = {0, 0};
  __asm__ volatile("lidt %0; int $3" : : "m"(no_idt));
  for (;;) {}
`;
/** The one hint the own path gives before a FAIL line of status 0, 124 or 137. */
const HINT = "hint: run make boot DEBUG=1 for the CPU fault summary";
/** The last line a recipe printed: the FAIL line of a failure, without make's own lines. */
const lastLine = (stderr: string): string =>
  recipeErrorLines(stderr).at(-1) ?? "";

/** A workspace with the real kernel and boot test `name`, whose kmain asks the frames of `frames`. */
const vgaBootTest = async (
  name: string,
  frames: readonly string[],
): Promise<string> => {
  const workspace = await kernelWorkspace(KERNEL_OK);
  await writeBootTest(workspace, name, {
    main: vgaKernel(frames),
    expect: "kernel ok\n",
  });
  return workspace;
};

const TITLE =
  "skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH, or without a built rea CLI that knows invention-boot";

describe.skipIf(!haveKernelTools || !haveBootHarness)(
  `kernel workspace frames: the frame files through make boot (${TITLE})`,
  () => {
    it("passes a boot test whose frame file checks the blue screen, printing nothing", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      const booted = make(workspace, "boot", "TEST=vga");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 120_000);

    it("fails the same run on a frame file of the wrong colour, naming the file and the line", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(
        workspace,
        "tests/boot_vga.frame",
        BLUE_FRAME.replaceAll("0000aa", "ff0000"),
      );
      const booted = make(workspace, "boot", "TEST=vga");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain(
        "tests/boot_vga.frame:3: pixel 0 0 expected ff0000 within 4 per channel but the frame has ",
      );
      expect(lastLine(booted.stderr)).toMatch(/^FAIL boot vga: /u);
    }, 120_000);

    it("fails when the kernel never asks for the frame its file names", async () => {
      const workspace = await vgaBootTest("vga", []);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      const booted = make(workspace, "boot", "TEST=vga");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("frame vga was never requested");
      expect(lastLine(booted.stderr)).toMatch(/^FAIL boot vga: /u);
    }, 120_000);

    it("passes a kernel that asks for two frames, each answered by its file", async () => {
      const workspace = await vgaBootTest("vga", ["vga", "late"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      await put(workspace, "tests/boot_vga.late.frame", BLUE_FRAME);
      const booted = make(workspace, "boot", "TEST=vga");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 120_000);

    it("fails a kernel that asks for one of two frames, naming the frame it never asked for", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      await put(workspace, "tests/boot_vga.late.frame", BLUE_FRAME);
      const booted = make(workspace, "boot", "TEST=vga");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("frame late was never requested");
      expect(lastLine(booted.stderr)).toMatch(/^FAIL boot vga: /u);
    }, 120_000);

    it("boots the real kernel through its frame file with plain make boot", async () => {
      const workspace = await kernelWorkspace(vgaKernel(["kernel"]));
      await put(workspace, "tests/boot_kernel.frame", BLUE_FRAME);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 120_000);
  },
);

describe.skipIf(!haveKernelTools || !haveBootHarness)(
  `kernel workspace frames: REA_BOOT and DEBUG=1 (${TITLE})`,
  () => {
    it("fails with the line that names REA_BOOT when the command line empties it", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      const booted = make(workspace, "boot", "TEST=vga", "REA_BOOT=");
      expect(booted.status).not.toBe(0);
      expect(booted.stdout).toBe("");
      expect(lastLine(booted.stderr)).toBe(
        "FAIL boot vga: a frame file needs the boot harness and REA_BOOT is empty: ia invent writes .rea-boot.mk, or pass REA_BOOT=<command> to make",
      );
    }, 120_000);

    it("ends with the no-verdict line when REA_BOOT names a script that does not exist", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      const missing = join(workspace, "missing-harness.js");
      const booted = make(
        workspace,
        "boot",
        "TEST=vga",
        `REA_BOOT=${process.execPath} ${missing}`,
      );
      expect(booted.status).not.toBe(0);
      expect(lastLine(booted.stderr)).toMatch(
        /^FAIL boot vga: the boot harness gave no verdict \(exit status \d+\): check REA_BOOT in \.rea-boot\.mk$/u,
      );
    }, 120_000);

    it("keeps the fault line and the debug folder, and ends with status 0, for a kernel that triple-faults", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("kernel ok", TRIPLE_FAULT),
      );
      const booted = make(workspace, "boot", "DEBUG=1");
      expect(booted.status).not.toBe(0);
      const lines = recipeErrorLines(booted.stderr);
      expect(lines.some((line) => line.startsWith("fault: "))).toBe(true);
      expect(booted.stderr).toContain(
        "debug files kept in build/debug_kernel (kernel.elf, qemu.log, pictures of failed frames)",
      );
      expect(lines.at(-1)).toMatch(/^FAIL boot kernel: QEMU exit status 0 \(/u);
      const kept = join(workspace, "build", "debug_kernel");
      expect(existsSync(join(kept, "kernel.elf"))).toBe(true);
      expect(existsSync(join(kept, "qemu.log"))).toBe(true);
    }, 120_000);

    it("prints nothing for a passing run with DEBUG=1, keeping the image and no log", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const booted = make(workspace, "boot", "DEBUG=1");
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
      const kept = join(workspace, "build", "debug_kernel");
      expect(existsSync(join(kept, "kernel.elf"))).toBe(true);
      expect(existsSync(join(kept, "qemu.log"))).toBe(false);
    }, 120_000);

    it("takes the plain path when DEBUG comes from the environment only", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const booted = spawnSync("make", ["boot", "REA_BOOT="], {
        cwd: workspace,
        encoding: "utf8",
        env: { ...process.env, DEBUG: "1" },
      });
      expect(booted.status, booted.stderr).toBe(0);
      expect(booted.stdout + booted.stderr).toBe("");
    }, 60_000);
  },
);

describe.skipIf(!haveKernelTools || !haveBootHarness)(
  `kernel workspace frames: the own path stays (${TITLE})`,
  () => {
    it("refuses a .qemu line before the harness, even beside a frame file", async () => {
      const workspace = await vgaBootTest("vga", ["vga"]);
      await put(workspace, "tests/boot_vga.frame", BLUE_FRAME);
      await put(workspace, "tests/boot_vga.qemu", "-display\nnone\n");
      const booted = make(workspace, "boot", "TEST=vga", "REA_BOOT=");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain(
        "FAIL boot vga: tests/boot_vga.qemu: line 1: -display is set by the boot run itself: remove it, and its value if it has one",
      );
      expect(booted.stderr).not.toContain("needs the boot harness");
    }, 120_000);

    it("gives the hint before the FAIL line when the kernel never exits", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("kernel ok", NEVER_EXIT),
      );
      const booted = make(workspace, "boot", "BOOT_TIMEOUT=3");
      expect(booted.status).not.toBe(0);
      const hint = booted.stderr.indexOf(HINT);
      const failure = booted.stderr.indexOf(
        "FAIL boot kernel: QEMU exit status 124",
      );
      expect(hint).toBeGreaterThan(-1);
      expect(failure).toBeGreaterThan(hint);
    }, 60_000);

    it("names the frame, not the time limit, when a kernel that asks for one hangs without a frame file", async () => {
      const workspace = await vgaBootTest("shot", ["shot"]);
      const booted = make(workspace, "boot", "TEST=shot", "BOOT_TIMEOUT=3");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain(
        "frame shot was requested, but no frame file gives its expectation",
      );
      expect(booted.stderr).not.toContain("DEBUG=1 for the CPU fault summary");
      expect(lastLine(booted.stderr)).toMatch(
        /^FAIL boot shot: frame shot was requested/u,
      );
    }, 60_000);
  },
);
