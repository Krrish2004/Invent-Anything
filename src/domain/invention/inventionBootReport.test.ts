import { describe, expect, it } from "vitest";

import { err, ok } from "../result.js";
import {
  BOOT_REPORT_LINE_CUT,
  BOOT_REPORT_SERIAL_LINES,
  bootReport,
  type BootOutcome,
} from "./inventionBootReport.js";

const NAME = "kernel";

const outcome = (over: Partial<BootOutcome> = {}): BootOutcome => ({
  expect: ok("2 expect lines matched in order"),
  exit: ok("QEMU exit status 1"),
  frames: 0,
  frameFailures: [],
  fault: null,
  serial: "one\ntwo\n",
  ...over,
});

describe("bootReport", () => {
  it("prints one boot ok line for a run that passed", () => {
    const report = bootReport(outcome({ fault: "exception 3" }), NAME);
    expect(report.passed).toBe(true);
    expect(report.lines).toEqual([
      "boot ok: 2 expect lines matched in order, QEMU exit status 1",
    ]);
  });

  it("counts the frames in the boot ok line", () => {
    expect(bootReport(outcome({ frames: 1 }), NAME).lines).toEqual([
      "boot ok: 2 expect lines matched in order, QEMU exit status 1, 1 frame ok",
    ]);
    const [line] = bootReport(outcome({ frames: 2 }), NAME).lines;
    expect(line).toMatch(/, 2 frames ok$/u);
  });

  it("ends a failure with the fault, the serial tail and one FAIL boot line", () => {
    const failed = outcome({
      expect: err("missing line: kernel ok"),
      exit: err("QEMU exit status 3 (the kernel called qemu_exit(1))"),
      frames: 1,
      frameFailures: ["frame desktop: 12 pixels differ"],
      fault: "exception 13 at eip 0x100042\n\n  error code 0x10\n",
    });
    expect(bootReport(failed, NAME)).toEqual({
      passed: false,
      lines: [
        "fault: exception 13 at eip 0x100042",
        "fault:   error code 0x10",
        "serial output:",
        "one",
        "two",
        "FAIL boot kernel: QEMU exit status 3 (the kernel called qemu_exit(1)); missing line: kernel ok; frame desktop: 12 pixels differ",
      ],
    });
  });

  it("fails a run on a frame failure alone", () => {
    const frameFailures = ["frame a: no capture"];
    const report = bootReport(outcome({ frameFailures }), NAME);
    expect(report.passed).toBe(false);
    expect(report.lines).toEqual([
      "serial output:",
      "one",
      "two",
      "FAIL boot kernel: frame a: no capture",
    ]);
  });

  it("names the boot test of the run in the FAIL line", () => {
    const { lines } = bootReport(outcome({ exit: err("x") }), "alpha");
    expect(lines.at(-1)).toBe("FAIL boot alpha: x");
  });

  it("shows the last 30 serial lines of a longer output", () => {
    const serial = Array.from({ length: 45 }, (_, i) => `line ${i + 1}\n`);
    const failed = outcome({ exit: err("x"), serial: serial.join("") });
    const { lines } = bootReport(failed, NAME);
    expect(lines).toHaveLength(1 + BOOT_REPORT_SERIAL_LINES + 1);
    expect(lines[0]).toBe("serial output (last 30 of 45 lines):");
    expect(lines[1]).toBe("line 16");
    expect(lines.at(-1)).toBe("FAIL boot kernel: x");
  });

  it("counts the lines only when some are left out", () => {
    const text = (count: number): string =>
      Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join("");
    const exact = bootReport(
      outcome({ exit: err("x"), serial: text(30) }),
      NAME,
    );
    expect(exact.lines[0]).toBe("serial output:");
    expect(exact.lines[1]).toBe("line 1");
    const over = bootReport(
      outcome({ exit: err("x"), serial: text(31) }),
      NAME,
    );
    expect(over.lines[0]).toBe("serial output (last 30 of 31 lines):");
    expect(over.lines[1]).toBe("line 2");
  });

  it("says so when there was no serial output", () => {
    const { lines } = bootReport(outcome({ exit: err("x"), serial: "" }), NAME);
    expect(lines).toEqual(["serial output: none", "FAIL boot kernel: x"]);
  });

  it("drops a CR line end, spells control characters and cuts a long line", () => {
    const long = "y".repeat(BOOT_REPORT_LINE_CUT + 50);
    const esc = String.fromCharCode(27);
    const nul = String.fromCharCode(0);
    const serial = `ok\r\ncol\tumn ${esc}[1m${nul}\r\n${long}`;
    const { lines } = bootReport(outcome({ exit: err("x"), serial }), NAME);
    expect(lines.slice(1, -1)).toEqual([
      "ok",
      "col\tumn \\x1b[1m\\x00",
      `${"y".repeat(BOOT_REPORT_LINE_CUT)}...`,
    ]);
  });

  it("ends every failing report with FAIL boot and the name", () => {
    const failures = [
      outcome({ exit: err("x") }),
      outcome({ expect: err("missing line: kernel ok") }),
      outcome({ frameFailures: ["frame a: no capture"] }),
      outcome({
        exit: err(
          "QEMU exit status 0 (the machine reset or shut down without qemu_exit, often a triple fault)",
        ),
        expect: err("missing line: kernel ok"),
        frameFailures: ["frame a: no capture"],
      }),
    ];
    for (const failed of failures) {
      const { lines } = bootReport(failed, NAME);
      expect(lines.at(-1), JSON.stringify(lines)).toMatch(
        new RegExp(`^FAIL boot ${NAME}: \\S`),
      );
    }
  });
});
