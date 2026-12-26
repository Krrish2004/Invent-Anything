import { describe, expect, it } from "vitest";

import {
  EXIT_OK,
  haveKernelTools,
  kernelWorkspace,
  kmainSource,
  make,
  writeAddModule,
  writeBootTest,
} from "../../fixtures/inventionKernelFixture.js";

const KERNEL_OK = kmainSource("kernel ok", EXIT_OK);
const NEVER_EXIT = "  for (;;) {}\n";
/** A second global `add`, in the real kmain file: the kernel still links, with its own. */
const SECOND_ADD = "int add(int a, int b) { return a - b; }\n";

describe.skipIf(!haveKernelTools)(
  "kernel workspace (skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH)",
  () => {
    it("boots the real kernel and matches its expect file", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      const booted = make(workspace, "boot");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("runs a boot test in place of the real kmain", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK);
      await writeBootTest(workspace, "smoke", {
        main: kmainSource("smoke", EXIT_OK),
        expect: "smoke\n",
      });
      const booted = make(workspace, "boot", "TEST=smoke");
      expect(booted.status, booted.stderr).toBe(0);
    }, 60_000);

    it("fails and names the first missing line, after the serial output", async () => {
      const workspace = await kernelWorkspace(
        KERNEL_OK,
        "kernel ok\nnever printed\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      const failure = "FAIL boot kernel: missing line: never printed";
      expect(booted.stderr).toContain(failure);
      const serial = booted.stderr.indexOf("\nkernel ok\n");
      expect(serial).toBeGreaterThan(-1);
      expect(serial).toBeLessThan(booted.stderr.indexOf(failure));
    }, 60_000);

    it("matches each expect line to its own serial line", async () => {
      const workspace = await kernelWorkspace(
        KERNEL_OK,
        "kernel ok\nkernel ok\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("missing line: kernel ok");
    }, 60_000);

    it("fails when the expect lines appear out of order", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("one\\ntwo", EXIT_OK),
        "two\none\n",
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("missing line: one");
    }, 60_000);

    it("fails when the kernel exits with a failure code", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("kernel ok", "  qemu_exit(1);\n"),
      );
      const booted = make(workspace, "boot");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("QEMU exit status 3 (");
      expect(booted.stderr).toContain("\nFAIL boot kernel: QEMU exit");
    }, 60_000);

    it("fails within the time limit when the kernel never exits", async () => {
      const workspace = await kernelWorkspace(
        kmainSource("kernel ok", NEVER_EXIT),
      );
      const started = Date.now();
      const booted = make(workspace, "boot", "BOOT_TIMEOUT=5");
      expect(booted.status).not.toBe(0);
      expect(booted.stderr).toContain("QEMU exit status 124 (");
      expect(Date.now() - started).toBeLessThan(30_000);
    }, 60_000);

    it("runs the real kernel and then the host tests", async () => {
      const workspace = await kernelWorkspace(KERNEL_OK + SECOND_ADD);
      await writeAddModule(workspace);
      const tested = make(workspace, "test");
      expect(tested.status, tested.stderr).toBe(0);
      const booted = tested.stdout.indexOf("== boot kernel\n");
      const hosted = tested.stdout.indexOf("== tests/test_add.c\n");
      expect(booted).toBeGreaterThan(-1);
      expect(hosted).toBeGreaterThan(booted);
    }, 60_000);
  },
);
