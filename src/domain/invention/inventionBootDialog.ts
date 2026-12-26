import { err, ok, type Result } from "../result.js";

/** Steps one dialog file may hold. */
const STEP_LIMIT = 200;
/** Characters one step may wait for or send. */
const TEXT_LIMIT = 1000;
/** Characters of serial output kept while a step waits (64 KiB). */
const BUFFER_KEPT = 64 * 1024;
/** Characters of that output shown when a dialog stops. */
const TAIL_SHOWN = 200;
/** Characters of a refused line that an error quotes. */
const QUOTE_CUT = 80;
/** The largest byte `send-hex` takes: above it a byte is no single character of the serial text. */
const MAX_BYTE = 0x7f;
const HEX_PAIRS = /^(?:[0-9a-fA-F]{2})+$/u;

/** One step of a dialog with the guest over its serial port. */
export interface DialogStep {
  /** `expect` waits for the text in the serial output; `send` writes the text to the serial input. */
  readonly kind: "expect" | "send";
  /** What is waited for, or exactly what is written: `send` has added its newline, `send-hex` adds nothing. */
  readonly text: string;
  /** The 1-based line of the step in its file. */
  readonly line: number;
}

/** What a dialog remembers between two chunks of serial output. */
export interface DialogState {
  /** The index of the step that waits; the number of steps when all are done. */
  readonly step: number;
  /** The serial output since the last step that was done: its last 64 KiB. */
  readonly buffer: string;
}

/** The next state, and the texts to write to the serial input, in order. */
interface DialogFeed {
  readonly state: DialogState;
  readonly send: string[];
}

/** The state before any serial output. */
export const BOOT_DIALOG_START: DialogState = { step: 0, buffer: "" };

type StepText = Pick<DialogStep, "kind" | "text">;

interface Form {
  /** What a line with no text is answered with. */
  readonly empty: string;
  /** The kind and the text of the step, or why the text is refused. */
  readonly read: (text: string) => Result<StepText, string>;
}

const withoutCr = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

/** The text with every control character but the tab spelled out, as the boot report spells serial lines. */
const visible = (text: string): string =>
  Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;
    const plain = (code >= 32 && code !== 127) || character === "\t";
    return plain ? character : `\\x${code.toString(16).padStart(2, "0")}`;
  }).join("");

/** The characters a `send-hex` line writes, or why its value is refused. */
const hexStep = (value: string): Result<StepText, string> => {
  const digits = value.replaceAll(/\s+/gu, "");
  if (!HEX_PAIRS.test(digits))
    return err(
      `send-hex needs pairs of hex digits, such as 03 or 1b 5b 41, but the line has ${quoted(value)}`,
    );
  const bytes = Array.from({ length: digits.length / 2 }, (_, index) =>
    Number.parseInt(digits.slice(2 * index, 2 * index + 2), 16),
  );
  const high = bytes.find((byte) => byte > MAX_BYTE);
  if (high !== undefined)
    return err(
      `send-hex takes the bytes 00 to 7f, and ${high.toString(16)} is above them`,
    );
  return ok<StepText>({ kind: "send", text: String.fromCodePoint(...bytes) });
};

const FORMS: Readonly<Record<string, Form>> = {
  expect: {
    empty: "expect needs a text: the serial output to wait for",
    read: (text) => ok<StepText>({ kind: "expect", text }),
  },
  send: {
    empty: "send needs a text; to send only a newline, write send-hex 0a",
    read: (text) => ok<StepText>({ kind: "send", text: `${text}\n` }),
  },
  "send-hex": {
    empty: "send-hex needs pairs of hex digits, such as 03",
    read: hexStep,
  },
};

/** The step of one line that is neither blank nor a comment, or why the line is refused. */
const readStep = (content: string): Result<StepText, string> => {
  const space = content.indexOf(" ");
  const keyword = space < 0 ? content : content.slice(0, space);
  const text = space < 0 ? "" : content.slice(space + 1);
  const form = Object.hasOwn(FORMS, keyword) ? FORMS[keyword] : undefined;
  if (form === undefined)
    return err(
      `unknown step ${quoted(keyword)}: write expect <text>, send <text> or send-hex <bytes>`,
    );
  if (text === "") return err(form.empty);
  if (text.length > TEXT_LIMIT)
    return err(
      `the text of a step holds at most ${TEXT_LIMIT} characters, and this one has ${text.length}`,
    );
  return form.read(text);
};

/**
 * Parse a dialog file (`tests/boot_<name>.dialog`): what a boot test says to the guest over the
 * serial port and what it waits for, one step per line; blank lines and lines starting with `#`
 * are skipped. The text of a step is everything after the first space, as written, so spaces at its
 * end count; only a CR at the end of the line is dropped.
 *
 *     expect <text>      the text must appear in the serial output, after the step before
 *     send <text>        the text and a newline are written to the serial input
 *     send-hex <bytes>   pairs of hex digits from 00 to 7f, written as they are (03 is Ctrl-C)
 *
 * An error reads `file:line: message` and names the first bad line. Refused: an unknown step, a
 * step with no text, a first step that is no expect (nothing may be sent before the guest has
 * shown that it listens), more than 200 steps, and a file with no step.
 */
export const parseBootDialog = (
  text: string,
  file: string,
): Result<DialogStep[], string> => {
  const steps: DialogStep[] = [];
  for (const [index, raw] of text.split("\n").entries()) {
    const content = withoutCr(raw).trimStart();
    if (content.trim() === "" || content.startsWith("#")) continue;
    const line = index + 1;
    const step = readStep(content);
    if (!step.ok) return err(`${file}:${line}: ${step.error}`);
    if (steps.length === 0 && step.value.kind !== "expect")
      return err(
        `${file}:${line}: the first step must be an expect: wait for output before you send`,
      );
    if (steps.length >= STEP_LIMIT)
      return err(`${file}:${line}: a dialog holds at most ${STEP_LIMIT} steps`);
    steps.push({ ...step.value, line });
  }
  if (steps.length === 0) return err(`${file}: it holds no step`);
  return ok(steps);
};

/**
 * The dialog, fed with the serial output chunk by chunk. The chunk joins the output kept since the
 * last step. While the step that waits is an expect whose text is in that output, the output is cut
 * after the match and the step is done; each send that follows a done step is returned in `send`,
 * in order, and is done too. So a send never goes out before the expect in front of it matched, and
 * an expect never matches output that came before the step in front of it was done. Once every step
 * is done the state no longer changes.
 */
export const feedBootDialog = (
  steps: readonly DialogStep[],
  state: DialogState,
  chunk: string,
): DialogFeed => {
  if (state.step >= steps.length) return { state, send: [] };
  const send: string[] = [];
  let buffer = (state.buffer + chunk).slice(-BUFFER_KEPT);
  let step = state.step;
  for (let next = steps[step]; next !== undefined; next = steps[step]) {
    if (next.kind === "send") send.push(next.text);
    else {
      const at = buffer.indexOf(next.text);
      if (at < 0) break;
      buffer = buffer.slice(at + next.text.length);
    }
    step += 1;
  }
  return { state: { step, buffer }, send };
};

/**
 * How a dialog came out once the run has ended: a pass when every step is done; else an error that
 * names the file and the line of the expect that still waits, its text in quotes, and the last 200
 * characters of the serial output since the last done step, control characters spelled out.
 */
export const dialogResult = (
  steps: readonly DialogStep[],
  state: DialogState,
  file: string,
): Result<string, string> => {
  const waiting = steps[state.step];
  const count = steps.length;
  if (waiting === undefined)
    return ok(`${count} dialog step${count === 1 ? "" : "s"} done`);
  const since = state.step === 0 ? "" : " since the last step";
  const tail = state.buffer.slice(-TAIL_SHOWN);
  const seen =
    tail === ""
      ? `no serial output came${since}`
      : `the serial output${since} ends: ${visible(tail)}`;
  return err(
    `dialog stopped at ${file}:${waiting.line}: "${visible(waiting.text)}" never appeared; ${seen}`,
  );
};
