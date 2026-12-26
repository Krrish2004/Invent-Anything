import type { Result } from "../result.js";
import { visible } from "./inventionBootRun.js";

/** Serial lines shown when a boot test fails. */
export const BOOT_REPORT_SERIAL_LINES = 30;
/** Characters of one serial line shown in a report. */
export const BOOT_REPORT_LINE_CUT = 200;

/** Everything known about one finished boot run. */
export interface BootOutcome {
  /** The result of matchBootExpect. */
  readonly expect: Result<string, string>;
  /** The result of bootExitResult. */
  readonly exit: Result<string, string>;
  /** Frames captured and found right. */
  readonly frames: number;
  /** One reason per failed frame: a refused request, a failed capture, a wrong picture. */
  readonly frameFailures: readonly string[];
  /** What is known about a fault (from QEMU's debug log or its own messages), or null. */
  readonly fault: string | null;
  /** The whole serial output. */
  readonly serial: string;
}

/** Whether the run passed, and the lines to print. */
export interface BootReport {
  readonly passed: boolean;
  readonly lines: string[];
}

const counted = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const withoutCr = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

/** One serial line as printed: no CR at its end, control characters spelled out, cut when long. */
const printable = (line: string): string => {
  const text = withoutCr(line);
  const cut = text.slice(0, BOOT_REPORT_LINE_CUT);
  return cut.length < text.length ? `${visible(cut)}...` : visible(cut);
};

const serialTail = (serial: string): string[] => {
  if (serial === "") return ["serial output: none"];
  const text = serial.endsWith("\n") ? serial.slice(0, -1) : serial;
  const lines = text.split("\n");
  const tail = lines.slice(-BOOT_REPORT_SERIAL_LINES);
  const header =
    tail.length < lines.length
      ? `serial output (last ${tail.length} of ${lines.length} lines):`
      : "serial output:";
  return [header, ...tail.map(printable)];
};

const faultLines = (fault: string | null): string[] =>
  (fault ?? "")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => `fault: ${line}`);

/**
 * The lines printed for the user. A run passes when the expect check and the exit rule pass and no
 * frame failed: one line starting with `boot ok:`, as before. Otherwise the fault summary, the end
 * of the serial output, and one last line `FAIL boot <name>: <reasons>`: the reasons of the exit
 * rule, of the expect check and of the frames, joined by a semicolon and a space in that order.
 * That last line is what both boot paths end a failure with, and it starts with `FAIL`, so the
 * failure lines of IA quote it. The fault never decides pass or fail: a test may raise an
 * exception on purpose.
 */
export const bootReport = (outcome: BootOutcome, name: string): BootReport => {
  const { exit, expect, frames, frameFailures } = outcome;
  if (exit.ok && expect.ok && frameFailures.length === 0) {
    const framed = frames > 0 ? [`${counted(frames, "frame")} ok`] : [];
    const parts = [expect.value, exit.value, ...framed];
    return { passed: true, lines: [`boot ok: ${parts.join(", ")}`] };
  }
  const reasons = [
    ...(exit.ok ? [] : [exit.error]),
    ...(expect.ok ? [] : [expect.error]),
    ...frameFailures,
  ];
  return {
    passed: false,
    lines: [
      ...faultLines(outcome.fault),
      ...serialTail(outcome.serial),
      `FAIL boot ${name}: ${reasons.join("; ")}`,
    ],
  };
};
