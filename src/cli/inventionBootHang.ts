import { execFile } from "node:child_process";
import { connect } from "node:net";
import { promisify } from "node:util";

import {
  hangLines,
  parseRegisters,
  pciLines,
} from "../domain/invention/inventionBootSnapshot.js";
import {
  parseNm,
  symbolFor,
  type SymbolTable,
} from "../domain/invention/inventionBootSymbols.js";
import { err, ok, type Result } from "../domain/result.js";

/** The hang side of `invention-boot`: what QEMU's monitor says about a guest that is still running at the time limit, and the names `nm` gives its addresses. */

/** What QEMU's human monitor prints when it waits for a command. */
const PROMPT = "(qemu) ";
/** Characters kept of one answer (16 KiB); a register dump and a device list have a few thousand. */
const ANSWER_KEPT = 16 * 1024;
const REGISTERS = "info registers";
const PCI = "info pci";
const DEFAULT_SAMPLES = 3;
const MAX_SAMPLES = 16;
const DEFAULT_GAP_MS = 100;
const DEFAULT_SNAPSHOT_MS = 2000;
/** Characters quoted of a register answer that was not understood. */
const UNREAD_CUT = 200;
/** The program that lists the symbols of an image. It is a variable so that the call below names no program. */
const NM_PROGRAM = "nm";
const NM_TIMEOUT_MS = 5000;
const NM_OUTPUT_BYTES = 16 * 1024 * 1024;
const CANCELLED = "the wait was cancelled";

const run = promisify(execFile);

/** What a command has printed after the line that echoes it; undefined until that line has ended. */
type Reply = string | undefined;

/** The reply with more monitor output: the echoed line is dropped, then 16 KiB are kept. */
const withOutput = (reply: Reply, output: string): Reply => {
  if (reply !== undefined) return (reply + output).slice(0, ANSWER_KEPT);
  const end = output.indexOf("\n");
  return end < 0 ? undefined : output.slice(end + 1, end + 1 + ANSWER_KEPT);
};

/**
 * Ask the QEMU monitor behind a unix socket several things in one conversation: wait for its
 * prompt, send a command, collect what it prints up to the next prompt, and so on. The value holds
 * one answer per command: the text after the line that echoes it, without CRs, at most 16 KiB.
 * Each command is one line; `gapMs` is a wait before each command after the first. Never rejects:
 * the time limit, an abort, a socket error and a closed socket are errors in words.
 */
export const askMonitor = (
  socketPath: string,
  commands: readonly string[],
  options: {
    readonly timeoutMs: number;
    readonly gapMs?: number | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<Result<string[], string>> =>
  new Promise((resolve) => {
    const { signal, timeoutMs, gapMs = 0 } = options;
    if (signal?.aborted === true) {
      resolve(err(CANCELLED));
      return;
    }
    const socket = connect(socketPath);
    const decoder = new TextDecoder();
    const answers: string[] = [];
    let sent = 0;
    let reply: Reply;
    let pending = "";
    let settled = false;
    let pause: NodeJS.Timeout | undefined;
    const finish = (result: Result<string[], string>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      clearTimeout(pause);
      signal?.removeEventListener("abort", onAbort);
      socket.destroy();
      resolve(result);
    };
    const onAbort = (): void => finish(err(CANCELLED));
    const limit = setTimeout(() => {
      const got = `${answers.length} of ${commands.length} answers`;
      finish(err(`the monitor gave ${got} within ${timeoutMs} ms`));
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    const send = (command: string): void => {
      sent += 1;
      reply = undefined;
      socket.write(`${command}\n`);
    };
    /** A prompt has come: the command before it is answered, and the next one goes out. */
    const onPrompt = (): void => {
      // A prompt between two commands, while the gap is waited out, answers nothing.
      if (sent > 0 && sent === answers.length) return;
      if (sent > 0) answers.push((reply ?? "").replaceAll("\r", "").trim());
      const next = commands[sent];
      if (next === undefined) finish(ok(answers));
      else if (sent === 0 || gapMs <= 0) send(next);
      else pause = setTimeout(() => send(next), gapMs);
    };
    socket.on("data", (chunk: Buffer) => {
      pending += decoder.decode(chunk, { stream: true });
      let prompt = pending.indexOf(PROMPT);
      while (prompt >= 0 && !settled) {
        reply = withOutput(reply, pending.slice(0, prompt));
        pending = pending.slice(prompt + PROMPT.length);
        onPrompt();
        prompt = pending.indexOf(PROMPT);
      }
      // No prompt is left: all but the end, which may begin one, is output of the command.
      const output = pending.length - (PROMPT.length - 1);
      if (output <= 0) return;
      reply = withOutput(reply, pending.slice(0, output));
      pending = pending.slice(output);
    });
    socket.on("error", (error) => {
      const reason = `${socketPath}: ${error.message}`;
      finish(err(`cannot use the QEMU monitor socket ${reason}`));
    });
    socket.on("close", () => {
      finish(err("the QEMU monitor closed its socket before it answered"));
    });
  });

/** What to say when the monitor answered but no answer holds an instruction pointer. */
const unread = (dump: string): string => {
  const first = dump.split("\n")[0]?.slice(0, UNREAD_CUT) ?? "";
  const said = first === "" ? "nothing" : first;
  return `the QEMU monitor's answer to ${REGISTERS} names no instruction pointer; it said: ${said}`;
};

/**
 * What a QEMU that is still running says about its guest, for the report of a boot that hit the
 * time limit; call it before QEMU is killed. The monitor is asked for the registers `samples`
 * times (3, at most 16; `gapMs` or 100 ms apart) and for the PCI devices once, in one conversation
 * of at most `timeoutMs` (2000 ms). The value is the line of `hangLines`, with symbol names when
 * `symbols` is given, then the lines of `pciLines`; or the one line `the QEMU monitor did not
 * answer: <reason>`. Never rejects.
 */
export const hangSnapshot = async (
  socketPath: string,
  options: {
    readonly samples?: number | undefined;
    readonly gapMs?: number | undefined;
    readonly timeoutMs?: number | undefined;
    readonly symbols?: SymbolTable | undefined;
    readonly signal?: AbortSignal | undefined;
  } = {},
): Promise<string[]> => {
  // Zero, a negative count and NaN read as 1; a fraction loses its part.
  const wanted = Math.trunc(options.samples ?? DEFAULT_SAMPLES) || 1;
  const count = Math.min(Math.max(wanted, 1), MAX_SAMPLES);
  const commands = [...Array.from({ length: count }, () => REGISTERS), PCI];
  const asked = await askMonitor(socketPath, commands, {
    timeoutMs: options.timeoutMs ?? DEFAULT_SNAPSHOT_MS,
    gapMs: options.gapMs ?? DEFAULT_GAP_MS,
    signal: options.signal,
  });
  if (!asked.ok) return [`the QEMU monitor did not answer: ${asked.error}`];
  const dumps = asked.value.slice(0, count);
  const samples = dumps.flatMap((dump) => parseRegisters(dump) ?? []);
  const { symbols } = options;
  const symbolOf =
    symbols === undefined
      ? undefined
      : (address: bigint) => symbolFor(symbols, address);
  return [
    ...hangLines(samples, symbolOf),
    ...(samples.length === 0 ? [unread(dumps[0] ?? "")] : []),
    ...pciLines(asked.value[count] ?? ""),
  ];
};

/**
 * The code symbols of a kernel image, read with `nm -n`: no shell, at most 16 MiB of output and
 * `timeoutMs` (5000 ms); `nm` names another program to run. Undefined on any failure: no such
 * program or image, an image without code symbols, too much output, too slow a run. Never rejects.
 */
export const readSymbols = async (
  image: string,
  options: {
    readonly nm?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly signal?: AbortSignal | undefined;
  } = {},
): Promise<SymbolTable | undefined> => {
  try {
    const program = options.nm ?? NM_PROGRAM;
    const { stdout } = await run(program, ["-n", "--", image], {
      timeout: options.timeoutMs ?? NM_TIMEOUT_MS,
      maxBuffer: NM_OUTPUT_BYTES,
      encoding: "utf8",
      killSignal: "SIGKILL",
      ...(options.signal !== undefined && { signal: options.signal }),
    });
    const table = parseNm(stdout);
    return table.names.length > 0 ? table : undefined;
  } catch {
    // The addresses of the report stay bare; why nm failed does not matter to it.
    return undefined;
  }
};
