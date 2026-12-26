import { readFile, rm, stat } from "node:fs/promises";
import { connect } from "node:net";

import { parsePpm } from "../domain/invention/inventionFrame.js";
import { checkFrame } from "../domain/invention/inventionFrameCheck.js";
import type { FrameExpectation } from "../domain/invention/inventionFrameExpect.js";
import { err, ok, type Result } from "../domain/result.js";
import { writeFrameArtifacts } from "./inventionFrameArtifacts.js";

/** The monitor side of `invention-boot`: a picture of the display of a running QEMU, taken over its monitor socket and checked. */

/** What QEMU's human monitor prints when it waits for a command. */
const PROMPT = "(qemu) ";
/** Characters of monitor output kept while a prompt is awaited; an answer is a line or two. */
const REPLY_KEPT = 4096;
/** A file name the monitor reads as one word without quotes. */
const PLAIN_PATH = /^[\w./+-]+$/u;
/** Bytes a screendump may have (64 MiB); the picture of a 3840x2160 display has under 24 MiB. */
const DUMP_LIMIT = 64 * 1024 * 1024;
const STOPPED = "QEMU stopped before its monitor answered";

/** A file name as a monitor command takes it: as written, or in double quotes when it needs them. */
const monitorPath = (path: string): string => {
  if (PLAIN_PATH.test(path)) return path;
  const escaped = path
    .replace(/[\\"]/gu, "\\$&")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r");
  return `"${escaped}"`;
};

/**
 * What the monitor printed in answer to a command: the text after the line that echoes the
 * command, without its CRs. Empty when the monitor had nothing to say, as after a good screendump.
 */
const answerText = (reply: string): string => {
  const answer = reply.slice(reply.indexOf("\n") + 1);
  return answer.replaceAll("\r", "").trim();
};

/**
 * Ask the QEMU monitor behind a unix socket to write the display into `file`: wait for its prompt,
 * send `screendump`, wait for the next prompt. The value is what the monitor printed in answer.
 * Never rejects. An abort of `signal` ends the wait, so does a monitor that closes its socket.
 */
const askScreendump = (
  socketPath: string,
  file: string,
  signal: AbortSignal,
): Promise<Result<string, string>> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(err(STOPPED));
      return;
    }
    const socket = connect(socketPath);
    let reply = "";
    let sent = false;
    const finish = (result: Result<string, string>): void => {
      signal.removeEventListener("abort", onAbort);
      socket.destroy();
      resolve(result);
    };
    const onAbort = (): void => finish(err(STOPPED));
    signal.addEventListener("abort", onAbort, { once: true });
    socket.on("data", (chunk: Buffer) => {
      reply = (reply + chunk.toString("utf8")).slice(-REPLY_KEPT);
      const prompt = reply.indexOf(PROMPT);
      if (prompt < 0) return;
      if (sent) {
        finish(ok(answerText(reply.slice(0, prompt))));
        return;
      }
      sent = true;
      reply = reply.slice(prompt + PROMPT.length);
      socket.write(`screendump ${monitorPath(file)}\n`);
    });
    socket.on("error", (error) => {
      const reason = `${socketPath}: ${error.message}`;
      finish(err(`cannot use the QEMU monitor socket ${reason}`));
    });
    socket.on("close", () => {
      finish(err("the QEMU monitor closed its socket before it answered"));
    });
  });

/** One frame to capture and check. */
export interface FrameCapture {
  /** The frame's name, as the kernel printed it. */
  readonly name: string;
  /** The monitor socket of the running QEMU. */
  readonly socket: string;
  /** Where QEMU writes the picture; QEMU and the harness share a working directory. */
  readonly file: string;
  readonly expectation: FrameExpectation;
  /** Aborted when QEMU stops, so a capture never waits for a monitor that is gone. */
  readonly signal: AbortSignal;
  /** The most bytes a screendump may have to be read; 64 MiB when left out. */
  readonly maxBytes?: number | undefined;
  readonly onArtifact?: ((file: string) => void) | undefined;
}

/** The size in bytes of the screendump QEMU wrote, or null when there is no such file. */
const dumpSize = async (file: string): Promise<number | null> => {
  try {
    const found = await stat(file);
    return found.size;
  } catch {
    return null;
  }
};

/** The bytes of a fresh screendump of the display, or why there is none. */
const screendump = async (
  capture: FrameCapture,
): Promise<Result<Buffer, string>> => {
  const { file } = capture;
  // A picture left by an earlier run must never be the one that is checked.
  await rm(file, { force: true });
  const answer = await askScreendump(capture.socket, file, capture.signal);
  if (!answer.ok) return answer;
  const size = await dumpSize(file);
  if (size === null) {
    const said =
      answer.value === "" ? "" : `; the monitor said: ${answer.value}`;
    return err(`QEMU wrote no screendump to ${file}${said}`);
  }
  const limit = capture.maxBytes ?? DUMP_LIMIT;
  if (size <= limit) return ok(await readFile(file));
  // A display that large is a driver gone wrong; its picture is not read and not kept.
  await rm(file, { force: true });
  return err(
    `the screendump is ${size} bytes, more than the ${limit} a picture may have, so it was removed`,
  );
};

/**
 * Capture the display of the running QEMU through its monitor and check the picture against the
 * frame's expectation. Returns the failures, none when the frame passes: a capture that did not
 * work is one failure, `frame <name>: <reason>`, and a wrong picture gives one line per failed
 * check, as `checkFrame` words them. The picture of a frame that passes is removed; one that fails
 * a check or cannot be parsed stays in `file`, so it can be looked at. Never rejects.
 */
export const captureFrame = async (
  capture: FrameCapture,
): Promise<string[]> => {
  const failed = (reason: string): string[] => [
    `frame ${capture.name}: ${reason}`,
  ];
  try {
    const bytes = await screendump(capture);
    if (!bytes.ok) return failed(bytes.error);
    const frame = parsePpm(bytes.value);
    if (!frame.ok) {
      capture.onArtifact?.(capture.file);
      return failed(`${capture.file}: ${frame.error}`);
    }
    const failures = checkFrame(frame.value, capture.expectation);
    // Only a failure needs its picture, and a picture takes megabytes of disk.
    if (failures.length === 0) await rm(capture.file, { force: true });
    else {
      capture.onArtifact?.(capture.file);
      const notes = await writeFrameArtifacts(
        {
          name: capture.name,
          file: capture.file,
          frame: frame.value,
          expectation: capture.expectation,
        },
        capture.onArtifact,
      );
      return [...failures, ...notes];
    }
    return [];
  } catch (cause) {
    return failed(cause instanceof Error ? cause.message : String(cause));
  }
};
