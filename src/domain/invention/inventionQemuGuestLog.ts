import { err, ok, type Result } from "../result.js";
import { compareUnicodeCodePoints } from "../unicodeCodePointOrder.js";

/**
 * What QEMU's log says about a device, beside the CPU: the errors its device models charge to the
 * guest (`-d guest_errors`) and the trace events a boot test names (`-trace <name>`). Both land in
 * the `-D` file, among the interrupt and reset lines `inventionQemuLog.ts` reads when those are
 * logged too. The lines as they are expected:
 *   virtio_gpu_set_scanout: illegal scanout id specified 5
 *   Invalid read at addr 0xFED40030, size 1, region '(null)', reason: rejected
 *   virtio_gpu_cmd_res_flush res 0x1, w 640, h 480, x 0, y 0
 *   12345@1700000000.123456:virtio_gpu_cmd_get_display_info
 * Every shape here is written from knowledge of QEMU and is unchecked against the installed
 * version. Nothing here throws on a text it does not know.
 */

/**
 * The line shapes of the interrupt and reset log, each tested on a trimmed line: a raised
 * exception, a delivered one, an interrupt request, a triple fault, a reset banner, an SMM line,
 * and a line of the register dump QEMU writes after each (`EAX=...`, `ES =...`, `XMM00=...`).
 */
const INTERRUPT_LOG: readonly RegExp[] = [
  /^check_exception old: 0x[0-9a-f]+ new 0x[0-9a-f]+/iu,
  /^\d+: v=[0-9a-f]+ e=[0-9a-f]+\b/iu,
  /^Servicing hardware INT=0x[0-9a-f]+/iu,
  /^Triple fault\b/iu,
  /^CPU Reset \(CPU \d+\)/u,
  /^SMM: /u,
  /^[A-Z][A-Za-z0-9]{1,7} ?=/u,
];
/** A trace line: the event name and its values, after the thread and time QEMU may put first. */
const TRACE_LINE = /^(\d+@[\d.]+:)?([a-z][a-z0-9_]*)(?: |$)/u;
/** A trace event name as a trace file may hold it. */
const TRACE_NAME = /^[a-z][a-z0-9_]{0,99}$/u;

/** Characters kept of one guest error line. */
const GUEST_LINE_CUT = 200;
/** Different guest error lines quoted; the rest are counted. */
const GUEST_LINES = 20;
/** Event names one trace file may hold. */
const TRACE_LIMIT = 32;
/** Event names listed for one pattern. */
const LISTED_EVENTS = 200;
/** Characters of a refused line that an error quotes. */
const QUOTE_CUT = 80;

/**
 * The QEMU arguments that send the log to the file `log`: guest errors always, and the interrupts
 * and resets `qemuFaultSummary` reads when `interrupts` is true. Guest errors alone cost nothing
 * while the driver is right; the interrupt log grows with every interrupt the kernel takes.
 */
export const guestLogArgs = (log: string, interrupts: boolean): string[] => [
  "-d",
  interrupts ? "guest_errors,int,cpu_reset" : "guest_errors",
  "-D",
  log,
];

/** The event a trimmed log line names and whether the thread and time stand before it, or undefined. */
const tracedEvent = (
  line: string,
): { readonly name: string; readonly stamped: boolean } | undefined => {
  const [, stamp, name] = TRACE_LINE.exec(line) ?? [];
  return name === undefined
    ? undefined
    : { name, stamped: stamp !== undefined };
};

/**
 * True for a trace line. Without the thread and time before it, a line counts only when its first
 * word holds an underscore, as trace event names do: a guest error may start with a plain word
 * (`unsupported keyboard cmd=0x..`), and it must not be taken for an event.
 */
const isTraceLine = (line: string): boolean => {
  const event = tracedEvent(line);
  return event !== undefined && (event.stamped || event.name.includes("_"));
};

/**
 * The guest errors of a QEMU log: every non-blank line that is no line of the interrupt and reset
 * log and no trace line, trimmed and cut to 200 characters. A line that repeats is given once, with
 * its count; after 20 different lines the rest are counted in one last line. Empty for a clean log.
 */
export const guestErrorLines = (log: string): string[] => {
  const counts = new Map<string, number>();
  for (const raw of log.split("\n")) {
    const line = raw.trim();
    if (line === "" || isTraceLine(line)) continue;
    if (INTERRUPT_LOG.some((shape) => shape.test(line))) continue;
    const text = line.slice(0, GUEST_LINE_CUT);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const lines = Array.from(counts, ([text, times]) =>
    times > 1 ? `${text} (${times} times)` : text,
  );
  const hidden = lines.length - GUEST_LINES;
  return hidden > 0
    ? [...lines.slice(0, GUEST_LINES), `... and ${hidden} more`]
    : lines;
};

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

/**
 * Parse the text of a trace file, used as `tests/boot_<name>.trace`: the QEMU trace events a boot
 * test expects, one name per line (a lower-case letter, then lower-case letters, digits and
 * underscores), in the order in which the events must occur. A name may repeat, for an event that
 * must occur again. Blank lines and lines starting with `#` are ignored. `file` is the name the
 * file is reported under: an error reads `file:line: message` and names the first bad line. A file
 * with no name is refused, because it could never fail, and so is one with more than 32.
 */
export const parseTraceFile = (
  text: string,
  file: string,
): Result<string[], string> => {
  const events: string[] = [];
  for (const [index, raw] of text.split("\n").entries()) {
    const name = raw.trim();
    if (name === "" || name.startsWith("#")) continue;
    const at = `${file}:${index + 1}`;
    if (!TRACE_NAME.test(name))
      return err(
        `${at}: ${quoted(name)} is no trace event name: write one name per line, in lower-case letters, digits and underscores, and a comment on a line of its own`,
      );
    if (events.length === TRACE_LIMIT)
      return err(`${at}: more than ${TRACE_LIMIT} trace events`);
    events.push(name);
  }
  if (events.length === 0)
    return err(`${file}: no trace event found: the file could never fail`);
  return ok(events);
};

/** The QEMU arguments that write each of the events to the log: `-trace <name>`, each name once. */
export const traceArgs = (events: readonly string[]): string[] =>
  [...new Set(events)].flatMap((event) => ["-trace", event]);

/** The first wanted event that the log does not show in its turn. */
interface MissingTrace {
  readonly event: string;
  /** Which name of the trace file it is, from 1; comment and blank lines are not counted. */
  readonly position: number;
  /** The event matched before it, or null when it is the first. */
  readonly after: string | null;
}

/**
 * Check a QEMU log against the events of a trace file. A log line names an event when it starts
 * with the name, followed by a space or by the line end; QEMU may put `<thread>@<time>:` first.
 * The wanted events must occur in their order among the events the log names, with any other
 * lines between them: undefined when they do, else the first one that is missing.
 */
export const missingTrace = (
  log: string,
  events: readonly string[],
): MissingTrace | undefined => {
  let matched = 0;
  for (const line of log.split("\n")) {
    const wanted = events[matched];
    if (wanted === undefined) break;
    if (tracedEvent(line.trim())?.name === wanted) matched += 1;
  }
  const event = events[matched];
  if (event === undefined) return undefined;
  return { event, position: matched + 1, after: events[matched - 1] ?? null };
};

/**
 * The trace events of one QEMU build that hold `pattern`, from the list `-trace help` prints (one
 * name per line): sorted, each once, at most 200. The names differ between QEMU versions, so a
 * trace file is written from this list and not from memory.
 */
export const matchingTraceEvents = (
  help: string,
  pattern: string,
): string[] => {
  const names = help
    .split("\n")
    .map((line) => line.trim())
    .filter((name) => TRACE_NAME.test(name) && name.includes(pattern));
  return [...new Set(names)]
    .toSorted(compareUnicodeCodePoints)
    .slice(0, LISTED_EVENTS);
};
