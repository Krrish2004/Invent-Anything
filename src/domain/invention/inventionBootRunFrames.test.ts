import { describe, expect, it } from "vitest";

import {
  BOOT_FRAME_ACK,
  BOOT_FRAME_LIMIT,
  BOOT_FRAMES_START,
  feedBootFrames,
  type BootFrameRequest,
} from "./inventionBootRun.js";

const capture = (name: string) => ({ kind: "capture", name });

const feedAll = (chunks: readonly string[]): BootFrameRequest[] => {
  let state = BOOT_FRAMES_START;
  const requests: BootFrameRequest[] = [];
  for (const chunk of chunks) {
    const step = feedBootFrames(state, chunk);
    state = step.state;
    requests.push(...step.requests);
  }
  return requests;
};

describe("feedBootFrames", () => {
  it("reports a whole FRAME line as one capture request", () => {
    const serial = "boot\nFRAME desktop\nmore\n";
    expect(feedAll([serial])).toEqual([capture("desktop")]);
    expect(BOOT_FRAME_ACK).toBe("\n");
  });

  it("waits for the end of the line", () => {
    const first = feedBootFrames(BOOT_FRAMES_START, "FRAME a");
    expect(first.requests).toEqual([]);
    const second = feedBootFrames(first.state, "b\n");
    expect(second.requests).toEqual([capture("ab")]);
  });

  it("joins a request cut anywhere, even between its CR and its LF", () => {
    const characters = Array.from("x\nFRAME a-1_B\r\ny\n");
    expect(feedAll(characters)).toEqual([capture("a-1_B")]);
    const chunks = ["FRAME a\r\nFRAME b\r", "\nFRAME c\n"];
    expect(feedAll(chunks)).toEqual(["a", "b", "c"].map(capture));
  });

  it("reports each request once, however many chunks follow", () => {
    const chunks = ["FRAME a\n", "", "text", "\n", "FRAME b\nFRAME c\n"];
    expect(feedAll(chunks)).toEqual(["a", "b", "c"].map(capture));
  });

  it("ignores a line that only mentions FRAME", () => {
    const lines = [
      " FRAME a",
      "xFRAME a",
      "frame a",
      "FRAMES a",
      "FRAME\ta",
      "a FRAME b",
    ];
    expect(feedAll(lines.map((line) => `${line}\n`))).toEqual([]);
  });

  it("refuses a request whose name is not 1 to 64 letters, digits, _ and -", () => {
    const lines = [
      "FRAME",
      "FRAME ",
      "FRAME a b",
      "FRAME a ",
      "FRAME ../x",
      `FRAME ${"n".repeat(65)}`,
    ];
    for (const line of lines) {
      const requests = feedAll([`${line}\n`]);
      expect(requests.map((request) => request.kind)).toEqual(["refused"]);
    }
    const longest = "n".repeat(64);
    expect(feedAll([`FRAME ${longest}\n`])).toEqual([capture(longest)]);
    expect(feedAll(["FRAME a b\r\n"])).toEqual([
      {
        kind: "refused",
        reason:
          'frame request "FRAME a b" must be "FRAME <name>", the name 1 to 64 letters, digits, _ and -',
      },
    ]);
  });

  it("refuses a name requested twice and still takes later names", () => {
    expect(feedAll(["FRAME a\n", "FRAME a\nFRAME b\n"])).toEqual([
      capture("a"),
      { kind: "refused", reason: "frame a was requested twice" },
      capture("b"),
    ]);
  });

  it("keeps little of an endless line and takes the request after it", () => {
    let state = BOOT_FRAMES_START;
    for (let round = 0; round < 50; round += 1)
      state = feedBootFrames(state, "FRAME ".repeat(500)).state;
    expect(state.pending.length).toBeLessThanOrEqual(100);
    const step = feedBootFrames(state, "\nFRAME a\n");
    expect(step.requests.map((request) => request.kind)).toEqual([
      "refused",
      "capture",
    ]);
    expect(step.state.pending).toBe("");
  });

  it("answers 64 requests, refuses one more and passes over the rest", () => {
    const lines = Array.from({ length: 70 }, (_, i) => `FRAME f${i}\n`);
    const first = lines.slice(0, 40).join("");
    const requests = feedAll([first, ...lines.slice(40)]);
    expect(requests).toHaveLength(BOOT_FRAME_LIMIT + 1);
    expect(requests.slice(0, 2)).toEqual(["f0", "f1"].map(capture));
    expect(requests.at(-1)).toEqual({
      kind: "refused",
      reason: "more than 64 frame requests: the rest are not answered",
    });
  });
});
