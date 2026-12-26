import { describe, expect, it } from "vitest";

import { BOOT_ARGS_CASES } from "../../../tests/fixtures/inventionBootArgsCases.js";
import {
  BOOT_CONTROLLED_OPTIONS,
  bootQemuArgs,
  parseBootArgs,
  type BootQemu,
} from "./inventionBootArgs.js";

/** The names of the Makefile's BOOT_CONTROLLED variable, in its order. */
const CONTROLLED =
  "kernel serial monitor qmp display daemonize D d S s gdb pidfile nographic curses qmp-pretty mon vnc spice trace";

describe("BOOT_CONTROLLED_OPTIONS", () => {
  it("lists the options the boot run sets itself, in the order of the Makefile", () => {
    expect(BOOT_CONTROLLED_OPTIONS.join(" ")).toBe(CONTROLLED);
  });

  it("refuses every name with one dash and with two", () => {
    for (const name of BOOT_CONTROLLED_OPTIONS) {
      expect(parseBootArgs(`-${name}\n`).ok, name).toBe(false);
      expect(parseBootArgs(`--${name}\n`).ok, name).toBe(false);
    }
  });
});

describe("parseBootArgs on the shared argument cases", () => {
  for (const testCase of BOOT_ARGS_CASES) {
    it(`${testCase.title}`, () => {
      const result = parseBootArgs(testCase.text);
      if (testCase.args === null) {
        expect(result.ok, testCase.title).toBe(false);
        if (result.ok) return;
        expect(result.error.split("\n")).toEqual(testCase.refused);
        return;
      }
      expect(result.ok, testCase.title).toBe(true);
      if (!result.ok) return;
      expect(result.value).toEqual(testCase.args);
    });
  }

  it("refuses a NUL byte, which only the harness can meet", () => {
    expect(parseBootArgs("-name\na\u0000b\n")).toEqual({
      ok: false,
      error: "line 2: an argument cannot hold a NUL byte",
    });
  });
});

const RUN: BootQemu = {
  kernel: "build/kernel.elf",
  extra: [],
  monitorSocket: null,
  debugLog: null,
};

const FIXED = [
  "-kernel",
  "build/kernel.elf",
  "-serial",
  "stdio",
  "-display",
  "none",
  "-no-reboot",
  "-device",
  "isa-debug-exit,iobase=0xf4,iosize=0x04",
  "-m",
  "128M",
  "-nic",
  "none",
];

const built = (over: Partial<BootQemu> = {}): string[] => {
  const result = bootQemuArgs({ ...RUN, ...over });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe("bootQemuArgs", () => {
  it("gives the arguments of make boot, with the serial port on stdio", () => {
    expect(built()).toEqual(FIXED);
  });

  it("puts the memory and the network after the debug-exit device, before the rest", () => {
    const all = built({
      monitorSocket: "build/run/monitor.sock",
      debugLog: "build/run/qemu.log",
      extra: ["-vga", "std"],
    });
    expect(all).toEqual([
      ...FIXED,
      "-monitor",
      "unix:build/run/monitor.sock,server=on,wait=off",
      "-d",
      "guest_errors,int,cpu_reset",
      "-D",
      "build/run/qemu.log",
      "-vga",
      "std",
    ]);
  });

  it("adds only the monitor or only the debug log when asked", () => {
    expect(built({ monitorSocket: "m.sock" })).toEqual([
      ...FIXED,
      "-monitor",
      "unix:m.sock,server=on,wait=off",
    ]);
    expect(built({ debugLog: "q.log" })).toEqual([
      ...FIXED,
      "-d",
      "guest_errors,int,cpu_reset",
      "-D",
      "q.log",
    ]);
  });

  it("doubles a comma in the socket path, as QEMU's option syntax asks", () => {
    expect(built({ monitorSocket: "a,b/m.sock" })).toContain(
      "unix:a,,b/m.sock,server=on,wait=off",
    );
  });

  it("enables each trace once and starts the debugger on a Unix socket", () => {
    expect(
      built({
        debugLog: "q.log",
        interrupts: false,
        traces: ["a_b", "a_b", "c_d"],
        gdbSocket: "debug,local.sock",
      }),
    ).toEqual([
      ...FIXED,
      "-d",
      "guest_errors",
      "-D",
      "q.log",
      "-trace",
      "a_b",
      "-trace",
      "c_d",
      "-gdb",
      "unix:debug,,local.sock,server=on,wait=off",
      "-S",
    ]);
    const long = bootQemuArgs({ ...RUN, gdbSocket: "d".repeat(108) });
    expect(long).toMatchObject({
      ok: false,
      error: expect.stringContaining("debugger socket path"),
    });
  });

  it("refuses a socket path too long to bind, counted in bytes", () => {
    const longest = `${"d".repeat(103)}/m.s`;
    expect(built({ monitorSocket: longest })).toContain(
      `unix:${longest},server=on,wait=off`,
    );
    const long = bootQemuArgs({ ...RUN, monitorSocket: `${longest}k` });
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error).toContain("is 108 bytes long");
    const wide = "é".repeat(54);
    expect(bootQemuArgs({ ...RUN, monitorSocket: wide }).ok).toBe(false);
  });
});
