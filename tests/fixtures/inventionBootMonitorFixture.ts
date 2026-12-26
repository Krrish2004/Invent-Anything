import { writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";

import { onTestFinished } from "vitest";

import {
  parseFrameExpectation,
  type FrameExpectation,
} from "../../src/domain/invention/inventionFrameExpect.js";
import { createTestTempDirectory } from "./temporaryDirectory.js";

/** What a QEMU monitor prints to a new connection: a banner, then its prompt. */
export const GREETING =
  "QEMU 0.0.0 monitor - type 'help' for more information\r\n(qemu) ";
/** The failure of the frame `shot` when its capture ended before the monitor answered. */
export const STOPPED = "frame shot: QEMU stopped before its monitor answered";

/** The expectation written as `lines`, reported as `shot.frame`. */
export const expecting = (...lines: string[]): FrameExpectation => {
  const parsed = parseFrameExpectation(lines.join("\n"), "shot.frame");
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A binary PPM of one color, as `screendump` writes it. */
const ppm = (width: number, height: number, color: string): Buffer =>
  Buffer.concat([
    Buffer.from(`P6\n${width} ${height}\n255\n`),
    Buffer.alloc(width * height * 3, Buffer.from(color, "hex")),
  ]);
/** A red picture of 4 by 2 pixels. */
export const RED = ppm(4, 2, "ff0000");
/** The expectation lines that RED meets. */
export const IS_RED = ["size 4 2", "rect 0 0 4 2 ff0000"];

type Answer = (command: string, connection: Socket) => void;

export interface FakeMonitor {
  /** The folder of the socket; the pictures go here too. */
  readonly dir: string;
  readonly socket: string;
  /** Every command received, in order. */
  readonly commands: string[];
}

/** A QEMU monitor in this process: it greets each connection and hands every command to `answer`. */
export const fakeMonitor = async (
  answer: Answer,
  greet: (connection: Socket) => void = (connection) => {
    connection.write(GREETING);
  },
): Promise<FakeMonitor> => {
  const dir = await createTestTempDirectory("rea-boot-frames-");
  const socket = join(dir, "m.sock");
  const commands: string[] = [];
  const open: Socket[] = [];
  const server = createServer((connection) => {
    open.push(connection);
    connection.on("error", () => undefined);
    connection.on("data", (data) => {
      commands.push(data.toString("utf8"));
      answer(data.toString("utf8"), connection);
    });
    greet(connection);
  });
  await new Promise<void>((resolve) => {
    server.listen(socket, resolve);
  });
  onTestFinished(() => {
    for (const connection of open) connection.destroy();
    server.close();
  });
  return { dir, socket, commands };
};

/** How a fake monitor writes one answer to a connection. */
export type Send = (connection: Socket, text: string) => void;

const atOnce: Send = (connection, text) => {
  connection.write(text);
};

/** Writes `text` in two pieces, the second a little later, so a prompt arrives cut in two. */
export const inPieces: Send = (connection, text) => {
  connection.write(text.slice(0, -4));
  setTimeout(() => connection.write(text.slice(-4)), 30);
};

/**
 * Answers `screendump <file>` as QEMU does: it echoes the command, writes `picture` to the file
 * (nothing when null), prints `said` and prompts again.
 */
export const dumping = (
  picture: Buffer | null,
  said = "",
  send: Send = atOnce,
): Answer => {
  const answer: Answer = (command, connection) => {
    const file = /^screendump "?([^"\n]+)"?\n$/u.exec(command)?.[1];
    if (file !== undefined && picture !== null) writeFileSync(file, picture);
    send(connection, `${command.trimEnd()}\r\n${said}(qemu) `);
  };
  return answer;
};
