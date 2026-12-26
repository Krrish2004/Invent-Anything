import { err, ok, type Result } from "../result.js";
import { guestLogArgs, traceArgs } from "./inventionQemuGuestLog.js";

/**
 * Options the boot run gives QEMU itself, so a per-test argument file may not: the kernel, the
 * serial port, the monitor, the display, the debug log, a debugger or a paused start, and a detached
 * process. This is the list the
 * Makefile holds in its `BOOT_CONTROLLED` variable, in the same order; the pattern is built from it.
 */
export const BOOT_CONTROLLED_OPTIONS: readonly string[] = [
  "kernel",
  "serial",
  "monitor",
  "qmp",
  "display",
  "daemonize",
  "D",
  "d",
  "S",
  "s",
  "gdb",
  "pidfile",
  "nographic",
  "curses",
  "qmp-pretty",
  "mon",
  "vnc",
  "spice",
  "trace",
];
const CONTROLLED = new RegExp(
  `^-(?:${BOOT_CONTROLLED_OPTIONS.join("|")})$`,
  "u",
);
/** An argument that puts a character device on stdio, which carries the serial port. */
const USES_STDIO = /^(?:mon:)?stdio(?:,|$)|(?:^|,)backend=stdio(?:,|$)/u;
/** Bytes of a unix socket path that Linux (`sun_path`) and Node both accept. */
const SOCKET_PATH_BYTES = 107;

/** The blank characters the Makefile's awk program trims and splits on: space, tab and CR. */
const trimBlanks = (text: string): string =>
  text.replace(/^[ \t\r]+/u, "").replace(/[ \t\r]+$/u, "");

/** Why one argument line is refused, or undefined when it is passed on as written. */
const refusal = (line: string): string | undefined => {
  if (line.includes("\u0000")) return "an argument cannot hold a NUL byte";
  if (!line.startsWith("-"))
    return USES_STDIO.test(line)
      ? `"${line}" uses stdio, which the boot run keeps for the serial port`
      : undefined;
  const [first = line] = line.split(/[ \t\r]/u);
  const [option = first] = first.split("=", 1);
  if (CONTROLLED.test(option.startsWith("--") ? option.slice(1) : option))
    return `${first} is set by the boot run itself: remove it, and its value if it has one`;
  if (first !== line)
    return `one argument per line: put what follows ${first} on the next line, unquoted`;
  return undefined;
};

/**
 * Parse a per-test QEMU argument file (`tests/boot_<name>.qemu`): one argument per line, taken as
 * written after trimming the blanks of the Makefile's awk program (no quoting, no shell expansion);
 * blank lines and lines starting with `#` are skipped. Refused, each with its line number: an
 * option the harness controls (also when spelled with two dashes), an option with its value on the
 * same line, and a stdio character device.
 */
export const parseBootArgs = (text: string): Result<string[], string> => {
  const rows = text
    .split("\n")
    .map((raw, index) => ({ line: trimBlanks(raw), number: index + 1 }))
    .filter(({ line }) => line !== "" && !line.startsWith("#"));
  const refused = rows.flatMap(({ line, number }) => {
    const reason = refusal(line);
    return reason === undefined ? [] : [`line ${number}: ${reason}`];
  });
  return refused.length > 0
    ? err(refused.join("\n"))
    : ok(rows.map(({ line }) => line));
};

/** What one boot run asks of QEMU. */
export interface BootQemu {
  /** The kernel image to boot. */
  readonly kernel: string;
  /** The per-test arguments, as parseBootArgs returned them. */
  readonly extra: readonly string[];
  /** The unix socket where QEMU listens for monitor commands, or null for no monitor. */
  readonly monitorSocket: string | null;
  /** The file for QEMU's log, or null for no log. */
  readonly debugLog: string | null;
  readonly interrupts?: boolean;
  readonly traces?: readonly string[];
  readonly gdbSocket?: string | undefined;
}

const unixServer = (socket: string): string =>
  `unix:${socket.replaceAll(",", ",,")},server=on,wait=off`;

const logArgs = (run: BootQemu): string[] =>
  run.debugLog === null
    ? []
    : guestLogArgs(run.debugLog, run.interrupts ?? true);

/**
 * The QEMU arguments of one boot run, after the program name. The fixed part is what `make boot`
 * passes (no display, no reboot, the isa-debug-exit device at port 0xf4, 128 MiB of memory and no
 * network), with the serial port on stdio so the harness can read it and answer frame requests. A
 * comma in the socket path is doubled, as QEMU's option syntax asks; a socket path too long to bind
 * is refused.
 */
export const bootQemuArgs = (run: BootQemu): Result<string[], string> => {
  for (const [name, path] of [
    ["debugger", run.gdbSocket],
    ["monitor", run.monitorSocket],
  ] as const) {
    if (path == null) continue;
    if (path === "" || path.includes("\u0000"))
      return err(
        `the ${name} socket requires a nonempty path without NUL bytes`,
      );
    const bytes = Buffer.byteLength(path, "utf8");
    if (bytes > SOCKET_PATH_BYTES)
      return err(
        `the ${name} socket path is ${bytes} bytes long and a unix socket path holds at most ${SOCKET_PATH_BYTES}: use a shorter path, such as one relative to QEMU's working directory`,
      );
  }
  return ok([
    "-kernel",
    run.kernel,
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
    ...(run.monitorSocket === null
      ? []
      : ["-monitor", unixServer(run.monitorSocket)]),
    ...logArgs(run),
    ...traceArgs(run.traces ?? []),
    ...(run.gdbSocket === undefined
      ? []
      : ["-gdb", unixServer(run.gdbSocket), "-S"]),
    ...run.extra,
  ]);
};
