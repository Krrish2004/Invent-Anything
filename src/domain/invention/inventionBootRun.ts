import { err, ok, type Result } from "../result.js";

/** QEMU's exit status after `qemu_exit(0)`: isa-debug-exit turns code c into (c << 1) | 1. */
export const BOOT_SUCCESS_STATUS = 1;
/** What the harness writes to the kernel's serial input once it has handled a frame request. */
export const BOOT_FRAME_ACK = "\n";
/** Frame requests answered in one run; a kernel that asks for more is looping. */
export const BOOT_FRAME_LIMIT = 64;
/** Characters kept of a serial line that has not ended yet; a frame request is shorter. */
const FRAME_LINE_KEPT = 100;
const FRAME_REQUEST = /^FRAME ([A-Za-z0-9_-]{1,64})$/u;
const TIMED_OUT =
  "timed out: QEMU was still running at the time limit (the kernel had not called qemu_exit)";
const NO_QEMU_EXIT =
  "the machine reset or shut down without qemu_exit, often a triple fault";

const counted = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const withoutCr = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

const spelled = (character: string): string => {
  const code = character.codePointAt(0) ?? 0;
  const plain = (code >= 32 && code !== 127) || character === "\t";
  return plain ? character : `\\x${code.toString(16).padStart(2, "0")}`;
};

/** The text with every control character but the tab spelled out, so a stray CR shows as \x0d. */
export const visible = (text: string): string =>
  Array.from(text, spelled).join("");

/**
 * The expect check of `make boot`, by the rule of the Makefile's awk (`CHECK_ORDER`): one trailing
 * CR of an expect line is dropped, a line with no character other than space and tab is skipped,
 * and every other line is wanted as written; a serial line is never trimmed. Each wanted line must
 * be found, as a substring, in the serial output, in order, and each on a serial line of its own.
 * An expect file with no wanted line is refused, since any kernel would pass it. The value says
 * what matched; the error is the Makefile's `missing line: <text>`, control characters spelled
 * out, or `<expect path> has no expected line`, with the path as the caller gave it.
 */
export const matchBootExpect = (
  expectText: string,
  serial: string,
  expectPath: string,
): Result<string, string> => {
  const wanted = expectText
    .split("\n")
    .map(withoutCr)
    .filter((line) => /[^ \t]/u.test(line));
  if (wanted.length === 0) return err(`${expectPath} has no expected line`);
  let matched = 0;
  for (const line of serial.split("\n")) {
    const next = wanted[matched];
    if (next === undefined) break;
    if (line.includes(next)) matched += 1;
  }
  const missing = wanted[matched];
  if (missing === undefined)
    return ok(`${counted(matched, "expect line")} matched in order`);
  return err(`missing line: ${visible(missing)}`);
};

/** How the QEMU process ended, as the harness saw it. */
export interface BootExit {
  /** The exit status, or null when QEMU did not exit by itself. */
  readonly status: number | null;
  /** The signal that ended QEMU, or null. */
  readonly signal: string | null;
  /** True when the harness stopped QEMU because the time limit passed. */
  readonly timedOut: boolean;
}

/** What a status says of how the kernel ended, in the parentheses of the error. */
const statusMeaning = (status: number): string => {
  if (status === 0) return NO_QEMU_EXIT;
  if (status === 253)
    return "the kernel called qemu_exit with a code of 126 or more";
  if (status === 255) return "kmain returned";
  return status % 2 === 1
    ? `the kernel called qemu_exit(${(status - 1) / 2})`
    : "not a qemu_exit status, which is always odd";
};

/**
 * The exit rule of `make boot`: a run passes only when QEMU exits with the success status (1, which
 * is `qemu_exit(0)`). The time limit, a signal or any other status is an error that says which:
 * `QEMU exit status S (<meaning>)`. A status of 255 is kmain returning, 253 a qemu_exit code of
 * 126 or more, and 0 a reset or shutdown without qemu_exit.
 */
export const bootExitResult = (
  exit: BootExit,
  successStatus = BOOT_SUCCESS_STATUS,
): Result<string, string> => {
  const { status, signal } = exit;
  if (exit.timedOut) return err(TIMED_OUT);
  if (signal !== null) return err(`QEMU was killed by ${signal}`);
  if (status === null) return err("QEMU ended without an exit status");
  if (status === successStatus) return ok(`QEMU exit status ${status}`);
  return err(`QEMU exit status ${status} (${statusMeaning(status)})`);
};

/** What the harness does for one `FRAME` line; in both cases it then sends BOOT_FRAME_ACK. */
export type BootFrameRequest =
  | { readonly kind: "capture"; readonly name: string }
  | { readonly kind: "refused"; readonly reason: string };

/** What the frame handshake remembers between two chunks of serial output. */
export interface BootFrameState {
  /** The start of the serial line still being received. */
  readonly pending: string;
  /** The frame names requested so far. */
  readonly names: readonly string[];
  /** Requests reported so far, refused ones included. */
  readonly seen: number;
}

/** The next state, and the requests whose lines ended in the chunk, in order. */
export interface BootFrameStep {
  readonly state: BootFrameState;
  readonly requests: BootFrameRequest[];
}

/** The state before any serial output. */
export const BOOT_FRAMES_START: BootFrameState = {
  pending: "",
  names: [],
  seen: 0,
};

const lineStart = (text: string): string => text.slice(0, FRAME_LINE_KEPT);

const frameRequest = (
  line: string,
  names: readonly string[],
  seen: number,
): BootFrameRequest | undefined => {
  const text = withoutCr(line);
  if (text !== "FRAME" && !text.startsWith("FRAME ")) return undefined;
  if (seen > BOOT_FRAME_LIMIT) return undefined;
  if (seen === BOOT_FRAME_LIMIT)
    return {
      kind: "refused",
      reason: `more than ${BOOT_FRAME_LIMIT} frame requests: the rest are not answered`,
    };
  const name = FRAME_REQUEST.exec(text)?.[1];
  if (name === undefined)
    return {
      kind: "refused",
      reason: `frame request ${JSON.stringify(text)} must be "FRAME <name>", the name 1 to 64 letters, digits, _ and -`,
    };
  if (names.includes(name))
    return { kind: "refused", reason: `frame ${name} was requested twice` };
  return { kind: "capture", name };
};

/**
 * The frame handshake, fed with the serial output chunk by chunk. A kernel asks for a picture of
 * its display by printing the whole line `FRAME <name>`; it may then wait for one byte of serial
 * input. For each request, in order, the harness captures the display (or records the reason of a
 * refused one as a frame failure) and writes BOOT_FRAME_ACK. A line counts once, when its line end
 * arrives, wherever the chunks were cut; CR LF ends it as LF does. After BOOT_FRAME_LIMIT requests
 * one more is refused and the rest are passed over, so a looping kernel runs into the time limit.
 */
export const feedBootFrames = (
  state: BootFrameState,
  chunk: string,
): BootFrameStep => {
  const pieces = chunk.split("\n");
  const names = [...state.names];
  const requests: BootFrameRequest[] = [];
  let pending = state.pending;
  for (const piece of pieces.slice(0, -1)) {
    const line = lineStart(pending + piece);
    const request = frameRequest(line, names, state.seen + requests.length);
    pending = "";
    if (request === undefined) continue;
    requests.push(request);
    if (request.kind === "capture") names.push(request.name);
  }
  pending = lineStart(pending + (pieces.at(-1) ?? ""));
  const seen = state.seen + requests.length;
  return { state: { pending, names, seen }, requests };
};
