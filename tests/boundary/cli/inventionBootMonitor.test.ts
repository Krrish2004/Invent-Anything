import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { captureFrame } from "../../../src/cli/inventionBootMonitor.js";
import {
  dumping,
  expecting,
  fakeMonitor,
  GREETING,
  inPieces,
  IS_RED,
  RED,
  STOPPED,
  type FakeMonitor,
  type Send,
} from "../../fixtures/inventionBootMonitorFixture.js";

const capture = (
  monitor: FakeMonitor,
  lines: readonly string[],
  extra: { file?: string; signal?: AbortSignal; maxBytes?: number } = {},
) =>
  captureFrame({
    name: "shot",
    socket: monitor.socket,
    file: extra.file ?? join(monitor.dir, "shot.ppm"),
    expectation: expecting(...lines),
    signal: extra.signal ?? new AbortController().signal,
    ...(extra.maxBytes !== undefined && { maxBytes: extra.maxBytes }),
  });

/**
 * Sends an answer the way QEMU's readline echoes a command: the echo line first moves the cursor
 * left 2000 times and ends with an erase. That is more text than a capture keeps of one reply.
 */
const withReadlineEcho: Send = (connection, text) => {
  const erased = text.replace("\r\n", "\u001b[K\r\n");
  connection.write("\u001b[D".repeat(2000) + erased);
};

describe("captureFrame", () => {
  it("asks the monitor for a screendump and passes a picture that meets the expectation", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    expect(await capture(monitor, IS_RED)).toEqual([]);
    expect(monitor.commands).toHaveLength(1);
    expect(monitor.commands[0]).toContain(join(monitor.dir, "shot.ppm"));
  });

  it("returns one line for each failed check of a wrong picture", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const lines = ["pixel 0 0 00ff00", "size 4 2", "pixel 3 1 0000ff"];
    expect(await capture(monitor, lines)).toEqual([
      "shot.frame:1: pixel 0 0 expected 00ff00 but the frame has ff0000",
      "shot.frame:3: pixel 3 1 expected 0000ff but the frame has ff0000",
      `frame shot: see ${join(monitor.dir, "shot.png")} (the picture) and ${join(monitor.dir, "shot.txt")} (what it shows and where it differs)`,
    ]);
  });

  it("removes the picture of a frame that passes and keeps the picture of one that fails", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const file = join(monitor.dir, "shot.ppm");
    expect(await capture(monitor, IS_RED)).toEqual([]);
    expect(existsSync(file)).toBe(false);
    expect(await capture(monitor, ["pixel 0 0 00ff00"])).toHaveLength(2);
    expect(existsSync(file)).toBe(true);
    expect(existsSync(join(monitor.dir, "shot.png"))).toBe(true);
    expect(existsSync(join(monitor.dir, "shot.txt"))).toBe(true);
  });

  it("waits for each prompt even when it arrives cut in two", async () => {
    const answer = dumping(RED, "", inPieces);
    const monitor = await fakeMonitor(answer, (connection) => {
      inPieces(connection, GREETING);
    });
    expect(await capture(monitor, IS_RED)).toEqual([]);
    expect(monitor.commands).toHaveLength(1);
  });

  it("finds the prompt behind an echo line longer than the reply it keeps", async () => {
    const monitor = await fakeMonitor(dumping(RED, "", withReadlineEcho));
    expect(await capture(monitor, IS_RED)).toEqual([]);
    expect(monitor.commands).toHaveLength(1);
  });

  it("says what the monitor answered when it wrote no picture", async () => {
    const monitor = await fakeMonitor(dumping(null, "Error: boom\r\n"));
    const file = join(monitor.dir, "shot.ppm");
    expect(await capture(monitor, IS_RED)).toEqual([
      `frame shot: QEMU wrote no screendump to ${file}; the monitor said: Error: boom`,
    ]);
  });

  it("separates what the monitor answered from an echo line longer than the reply it keeps", async () => {
    const answer = dumping(null, "Error: boom\r\n", withReadlineEcho);
    const monitor = await fakeMonitor(answer);
    const file = join(monitor.dir, "shot.ppm");
    expect(await capture(monitor, IS_RED)).toEqual([
      `frame shot: QEMU wrote no screendump to ${file}; the monitor said: Error: boom`,
    ]);
  });

  it("never checks a picture that an earlier run left behind", async () => {
    const monitor = await fakeMonitor(dumping(null));
    const file = join(monitor.dir, "shot.ppm");
    await writeFile(file, RED);
    expect(await capture(monitor, IS_RED)).toEqual([
      `frame shot: QEMU wrote no screendump to ${file}`,
    ]);
    expect(existsSync(file)).toBe(false);
  });

  it("refuses a screendump that is not a binary PPM, naming the file", async () => {
    const monitor = await fakeMonitor(dumping(Buffer.from("not a picture")));
    const file = join(monitor.dir, "shot.ppm");
    expect(await capture(monitor, IS_RED)).toEqual([
      `frame shot: ${file}: not a binary PPM: the file does not start with "P6"`,
    ]);
  });

  it("neither reads nor keeps a screendump above the size limit", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const file = join(monitor.dir, "shot.ppm");
    const maxBytes = RED.length - 1;
    expect(await capture(monitor, IS_RED, { maxBytes })).toEqual([
      `frame shot: the screendump is ${RED.length} bytes, more than the ${maxBytes} a picture may have, so it was removed`,
    ]);
    expect(existsSync(file)).toBe(false);
    const fits = await capture(monitor, IS_RED, { maxBytes: RED.length });
    expect(fits).toEqual([]);
  });
});

describe("captureFrame and its monitor socket", () => {
  it("puts a file name the monitor would split in double quotes", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const file = join(monitor.dir, "my shot.ppm");
    expect(await capture(monitor, IS_RED, { file })).toEqual([]);
    expect(monitor.commands).toEqual([`screendump "${file}"\n`]);
  });

  it("fails with the socket's error when no monitor listens there", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const missing = { ...monitor, socket: join(monitor.dir, "none.sock") };
    const failures = await capture(missing, IS_RED);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(
      /^frame shot: cannot use the QEMU monitor socket .*none\.sock: /u,
    );
  });

  it("fails when the monitor closes its socket before it answers", async () => {
    const monitor = await fakeMonitor((_command, connection) => {
      connection.destroy();
    });
    expect(await capture(monitor, IS_RED)).toEqual([
      "frame shot: the QEMU monitor closed its socket before it answered",
    ]);
  });

  it("stops waiting for the monitor when the signal is aborted, before or during the wait", async () => {
    const silent = await fakeMonitor(dumping(RED), () => undefined);
    const before = AbortSignal.abort();
    const early = await capture(silent, IS_RED, { signal: before });
    expect(early).toEqual([STOPPED]);
    const during = new AbortController();
    setTimeout(() => during.abort(), 100);
    const failures = await capture(silent, IS_RED, { signal: during.signal });
    expect(failures).toEqual([STOPPED]);
    expect(silent.commands).toEqual([]);
  });
});
