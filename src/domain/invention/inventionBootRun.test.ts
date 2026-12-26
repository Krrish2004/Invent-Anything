import { describe, expect, it } from "vitest";

import { err, ok } from "../result.js";
import {
  BOOT_SUCCESS_STATUS,
  bootExitResult,
  matchBootExpect,
} from "./inventionBootRun.js";

const EXPECT_PATH = "tests/boot_kernel.expect";

describe("matchBootExpect", () => {
  it("finds each expect line in order, as part of a serial line", () => {
    const serial = "[0.1] serial ok\nnoise\n[0.2] kernel ok\n";
    expect(
      matchBootExpect("serial ok\nkernel ok\n", serial, EXPECT_PATH),
    ).toEqual(ok("2 expect lines matched in order"));
    expect(matchBootExpect("kernel ok", serial, EXPECT_PATH)).toEqual(
      ok("1 expect line matched in order"),
    );
  });

  it("names the first line that is missing", () => {
    const wanted = "kernel ok\nnever printed\n";
    expect(matchBootExpect(wanted, "kernel ok\n", EXPECT_PATH)).toEqual(
      err("missing line: never printed"),
    );
    expect(matchBootExpect("kernel ok\n", "", EXPECT_PATH)).toEqual(
      err("missing line: kernel ok"),
    );
  });

  it("gives each expect line a serial line of its own", () => {
    const wanted = "kernel ok\nkernel ok\n";
    expect(matchBootExpect(wanted, "kernel ok\n", EXPECT_PATH)).toEqual(
      err("missing line: kernel ok"),
    );
    expect(
      matchBootExpect(wanted, "kernel ok\nkernel ok", EXPECT_PATH).ok,
    ).toBe(true);
  });

  it("fails when the lines appear out of order", () => {
    expect(matchBootExpect("two\none\n", "one\ntwo\n", EXPECT_PATH)).toEqual(
      err("missing line: one"),
    );
  });

  it("drops one trailing CR of an expect line, and skips a line of CR only", () => {
    expect(matchBootExpect("a\r\n", "a\n", EXPECT_PATH).ok).toBe(true);
    expect(matchBootExpect("a\n\r\nb\n", "a\nb\n", EXPECT_PATH).ok).toBe(true);
    expect(matchBootExpect("a\r\r\n", "a\n", EXPECT_PATH)).toEqual(
      err("missing line: a\\x0d"),
    );
  });

  it("skips a line with no character other than space and tab", () => {
    expect(matchBootExpect("a\n \t \nb\n", "a\nb\n", EXPECT_PATH).ok).toBe(
      true,
    );
    expect(matchBootExpect(" \t \n", "a\n", EXPECT_PATH)).toEqual(
      err(`${EXPECT_PATH} has no expected line`),
    );
  });

  it("takes a wanted line as written, with its spaces", () => {
    expect(matchBootExpect("  a\n", "  a  \n", EXPECT_PATH).ok).toBe(true);
    expect(matchBootExpect("  a\n", "a\n", EXPECT_PATH)).toEqual(
      err("missing line:   a"),
    );
  });

  it("does not trim a serial line", () => {
    expect(matchBootExpect("a", "  a  \n", EXPECT_PATH).ok).toBe(true);
    expect(matchBootExpect(" a\n", "a\n", EXPECT_PATH).ok).toBe(false);
  });

  it("refuses an expect file that asks for no line, and names the path", () => {
    const refused = err(`${EXPECT_PATH} has no expected line`);
    expect(matchBootExpect("", "kernel ok\n", EXPECT_PATH)).toEqual(refused);
    expect(matchBootExpect("\n\n", "", EXPECT_PATH)).toEqual(refused);
  });

  it("spells a control character in the missing line, and keeps the tab", () => {
    expect(matchBootExpect("a\rb\n", "a\n", EXPECT_PATH)).toEqual(
      err("missing line: a\\x0db"),
    );
    expect(matchBootExpect("a\tb\n", "a\n", EXPECT_PATH)).toEqual(
      err("missing line: a\tb"),
    );
  });
});

const ended = (
  status: number | null,
  signal: string | null = null,
  timedOut = false,
) => ({ status, signal, timedOut });

describe("bootExitResult", () => {
  it("passes on the success status, which is 1 unless another is given", () => {
    expect(BOOT_SUCCESS_STATUS).toBe(1);
    expect(bootExitResult(ended(1))).toEqual(ok("QEMU exit status 1"));
    expect(bootExitResult(ended(3), 3)).toEqual(ok("QEMU exit status 3"));
    expect(bootExitResult(ended(1), 3)).toEqual(
      err("QEMU exit status 1 (the kernel called qemu_exit(0))"),
    );
  });

  it("names the code the kernel gave to qemu_exit", () => {
    expect(bootExitResult(ended(3))).toEqual(
      err("QEMU exit status 3 (the kernel called qemu_exit(1))"),
    );
    expect(bootExitResult(ended(85))).toEqual(
      err("QEMU exit status 85 (the kernel called qemu_exit(42))"),
    );
  });

  it("says 255 is kmain returning and 253 a code of 126 or more", () => {
    expect(bootExitResult(ended(255))).toEqual(
      err("QEMU exit status 255 (kmain returned)"),
    );
    expect(bootExitResult(ended(253))).toEqual(
      err(
        "QEMU exit status 253 (the kernel called qemu_exit with a code of 126 or more)",
      ),
    );
  });

  it("explains status 0 as a reset or shutdown without qemu_exit", () => {
    expect(bootExitResult(ended(0))).toEqual(
      err(
        "QEMU exit status 0 (the machine reset or shut down without qemu_exit, often a triple fault)",
      ),
    );
  });

  it("says an even status does not come from qemu_exit", () => {
    expect(bootExitResult(ended(2))).toEqual(
      err("QEMU exit status 2 (not a qemu_exit status, which is always odd)"),
    );
  });

  it("reports the time limit before a signal or a status", () => {
    const exits = [
      ended(null, "SIGKILL", true),
      ended(null, null, true),
      ended(1, null, true),
    ];
    for (const exit of exits) {
      const result = bootExitResult(exit);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/^timed out: /u);
    }
  });

  it("reports a signal, and an end with neither status nor signal", () => {
    expect(bootExitResult(ended(null, "SIGSEGV"))).toEqual(
      err("QEMU was killed by SIGSEGV"),
    );
    expect(bootExitResult(ended(null))).toEqual(
      err("QEMU ended without an exit status"),
    );
  });
});
