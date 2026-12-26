import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { frameHandshake } from "../../../src/cli/inventionBootRunnerFrames.js";
import type { FrameExpectation } from "../../../src/domain/invention/inventionFrameExpect.js";
import {
  dumping,
  expecting,
  fakeMonitor,
  IS_RED,
  RED,
  STOPPED,
  type FakeMonitor,
} from "../../fixtures/inventionBootMonitorFixture.js";

/** A handshake over `monitor`; each acknowledgement records how many commands the monitor had by then. */
const handshakeOver = (
  monitor: FakeMonitor,
  frames: ReadonlyMap<string, FrameExpectation>,
  ended = new AbortController().signal,
) => {
  const acknowledged: number[] = [];
  const handshake = frameHandshake(
    { frames, monitorSocket: monitor.socket, workDir: monitor.dir },
    ended,
    () => {
      acknowledged.push(monitor.commands.length);
    },
  );
  return { handshake, acknowledged };
};

describe("frameHandshake", () => {
  it("answers a request when its line ends, wherever the serial output was cut, and acknowledges it after the capture", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const frames = new Map([["shot", expecting(...IS_RED)]]);
    const { handshake, acknowledged } = handshakeOver(monitor, frames);
    for (const chunk of ["booting\nFRA", "ME shot\r", "\nafter\n"])
      handshake.feed(chunk);
    expect(await handshake.finish()).toEqual({ frames: 1, frameFailures: [] });
    expect(acknowledged).toEqual([1]);
    expect(monitor.commands[0]).toContain(join(monitor.dir, "shot.ppm"));
  });

  it("answers the requests in order, one capture at a time", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const frames = new Map([
      ["one", expecting(...IS_RED)],
      ["two", expecting(...IS_RED)],
    ]);
    const { handshake, acknowledged } = handshakeOver(monitor, frames);
    handshake.feed("FRAME one\nFRAME two\n");
    expect(await handshake.finish()).toEqual({ frames: 2, frameFailures: [] });
    expect(acknowledged).toEqual([1, 2]);
    expect(monitor.commands[0]).toContain("one.ppm");
    expect(monitor.commands[1]).toContain("two.ppm");
  });

  it("keeps the failures of a wrong picture and goes on to the next frame", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const frames = new Map([
      ["one", expecting("pixel 0 0 000000")],
      ["two", expecting(...IS_RED)],
    ]);
    const { handshake, acknowledged } = handshakeOver(monitor, frames);
    handshake.feed("FRAME one\nFRAME two\n");
    expect(await handshake.finish()).toEqual({
      frames: 1,
      frameFailures: [
        "shot.frame:1: pixel 0 0 expected 000000 but the frame has ff0000",
        `frame one: see ${join(monitor.dir, "one.png")} (the picture) and ${join(monitor.dir, "one.txt")} (what it shows and where it differs)`,
      ],
      frameArtifacts: ["one.ppm", "one.png", "one.txt"].map((file) =>
        join(monitor.dir, file),
      ),
    });
    expect(acknowledged).toHaveLength(2);
    // Only the frame that failed leaves its picture in the work directory.
    expect(existsSync(join(monitor.dir, "one.ppm"))).toBe(true);
    expect(existsSync(join(monitor.dir, "two.ppm"))).toBe(false);
  });

  it("counts a refused request and a frame nobody expects as failures, and acknowledges both", async () => {
    let acknowledged = 0;
    const handshake = frameHandshake(
      { frames: new Map(), monitorSocket: null, workDir: "unused" },
      new AbortController().signal,
      () => {
        acknowledged += 1;
      },
    );
    handshake.feed("FRAME bad name\nFRAME extra\n");
    const tally = await handshake.finish();
    expect(tally.frames).toBe(0);
    expect(tally.frameFailures).toHaveLength(2);
    expect(tally.frameFailures[0]).toContain('must be "FRAME <name>"');
    expect(tally.frameFailures[1]).toBe(
      "frame extra was requested, but no frame file gives its expectation",
    );
    expect(acknowledged).toBe(2);
  });

  it("reports an expected frame that the kernel never requested", async () => {
    const monitor = await fakeMonitor(dumping(RED));
    const frames = new Map([["shot", expecting(...IS_RED)]]);
    const { handshake, acknowledged } = handshakeOver(monitor, frames);
    handshake.feed("no request here\nFRAME");
    expect(await handshake.finish()).toEqual({
      frames: 0,
      frameFailures: [
        'frame shot was never requested: the kernel did not print the line "FRAME shot"',
      ],
    });
    expect(acknowledged).toEqual([]);
    expect(monitor.commands).toEqual([]);
  });

  it("ends a capture that still waits for the monitor when the run has ended", async () => {
    const silent = await fakeMonitor(dumping(RED), () => undefined);
    const frames = new Map([["shot", expecting(...IS_RED)]]);
    const ended = new AbortController();
    const { handshake } = handshakeOver(silent, frames, ended.signal);
    handshake.feed("FRAME shot\n");
    setTimeout(() => ended.abort(), 100);
    expect(await handshake.finish()).toEqual({
      frames: 0,
      frameFailures: [STOPPED],
    });
  });
});
