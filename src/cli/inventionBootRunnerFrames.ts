import { join } from "node:path";

import {
  BOOT_FRAMES_START,
  feedBootFrames,
  type BootFrameRequest,
} from "../domain/invention/inventionBootRun.js";
import type { FrameExpectation } from "../domain/invention/inventionFrameExpect.js";
import { captureFrame } from "./inventionBootMonitor.js";

/** The frame handshake of `invention-boot`: each `FRAME <name>` line of the serial output is answered, then acknowledged. */

/** The frames of one run: what the kernel must request, and where QEMU's monitor and the pictures are. */
export interface BootFrames {
  /** The expectation of each frame the kernel must request, by frame name. */
  readonly frames: ReadonlyMap<string, FrameExpectation>;
  /** The monitor socket of the running QEMU, or null when no frame is expected. */
  readonly monitorSocket: string | null;
  /** Where QEMU writes the picture of frame `<name>`, as `<name>.ppm`; it stays when the frame fails. */
  readonly workDir: string;
}

/** How the frames of one run came out. */
export interface FrameTally {
  /** Frames captured and found right. */
  readonly frames: number;
  /** One reason per failed frame; a frame that was expected and never requested is one. */
  readonly frameFailures: readonly string[];
  readonly frameArtifacts?: readonly string[];
}

/** The handshake of one run, fed with its serial output. */
export interface FrameHandshake {
  /** Take the next piece of serial output; each frame request in it is answered in turn. */
  readonly feed: (chunk: string) => void;
  /** The tally once every request is answered. Call it when the serial output has ended. */
  readonly finish: () => Promise<FrameTally>;
}

const neverRequested = (name: string): string =>
  `frame ${name} was never requested: the kernel did not print the line "FRAME ${name}"`;

/** What one frame request leads to: the failures it adds, none for a frame that passes. */
const answerFrame = async (
  request: BootFrameRequest,
  setup: BootFrames,
  ended: AbortSignal,
  onArtifact: (file: string) => void,
): Promise<string[]> => {
  if (request.kind === "refused") return [request.reason];
  const { name } = request;
  const expectation = setup.frames.get(name);
  const socket = setup.monitorSocket;
  if (expectation === undefined || socket === null)
    return [
      `frame ${name} was requested, but no frame file gives its expectation`,
    ];
  return captureFrame({
    name,
    socket,
    file: join(setup.workDir, `${name}.ppm`),
    expectation,
    signal: ended,
    onArtifact,
  });
};

/**
 * The frame handshake of one run. A request is a whole serial line `FRAME <name>`, as
 * `feedBootFrames` reads it. Requests are answered one at a time, in order: a frame with an
 * expectation is captured through the monitor and checked, a refused request or a frame nobody
 * expects is a failure. Each answer ends with `acknowledge`, whether the frame passed or not, so
 * the kernel goes on. An abort of `ended` ends a capture that still waits for the monitor.
 */
export const frameHandshake = (
  setup: BootFrames,
  ended: AbortSignal,
  acknowledge: () => void,
): FrameHandshake => {
  const failures: string[] = [];
  const artifacts: string[] = [];
  let state = BOOT_FRAMES_START;
  let frames = 0;
  let queue = Promise.resolve();
  const answer = async (request: BootFrameRequest): Promise<void> => {
    const failed = await answerFrame(request, setup, ended, (file) =>
      artifacts.push(file),
    );
    if (failed.length === 0) frames += 1;
    else failures.push(...failed);
    acknowledge();
  };
  return {
    feed: (chunk) => {
      const step = feedBootFrames(state, chunk);
      state = step.state;
      for (const request of step.requests)
        queue = queue.then(() => answer(request));
    },
    finish: async () => {
      await queue;
      const missing = [...setup.frames.keys()]
        .filter((name) => !state.names.includes(name))
        .map(neverRequested);
      return {
        frames,
        frameFailures: [...failures, ...missing],
        ...(artifacts.length > 0 && { frameArtifacts: artifacts }),
      };
    },
  };
};
