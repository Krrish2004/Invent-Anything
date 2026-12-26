import { EventEmitter } from "node:events";
import type { watch } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { ok } from "../../../src/domain/result.js";
import {
  isIgnoredWatchPath,
  runWatchLoop,
} from "../../../src/cli/inventionWatchLoop.js";

describe("isIgnoredWatchPath", () => {
  it.each([
    [".ia/invention.json", true],
    ["node_modules/x/index.js", true],
    ["a/dist/out.js", true],
    [".git/HEAD", true],
    ["src/a.ts", false],
    ["src/dist.ts", false],
  ])("%s -> %s", (path, ignored) => {
    expect(isIgnoredWatchPath(path)).toBe(ignored);
  });
});

describe("runWatchLoop", () => {
  it("debounces changes into one reverify run and stops on abort", async () => {
    vi.useFakeTimers();
    const emitter = Object.assign(new EventEmitter(), { close: vi.fn() });
    let notify: (event: string, filename: string | null) => void = () => {};
    const fakeWatch = ((_path: string, _options: unknown, listener: never) => {
      notify = listener;
      return emitter;
    }) as unknown as typeof watch;
    const reverify = vi.fn(async () =>
      ok({
        phase: "building",
        rebuilt: [
          { node_id: "1", passed: true },
          { node_id: "2", passed: false },
        ],
        remaining: ["3"],
      } as never),
    );
    const lines: string[] = [];
    const controller = new AbortController();
    const finished = runWatchLoop({
      workspace: "/w",
      debounceMs: 500,
      concurrency: 2,
      signal: controller.signal,
      service: { reverify } as never,
      write: (line) => lines.push(line),
      watch: fakeWatch,
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    });
    notify("change", "src/a.ts");
    notify("change", "src/b.ts");
    notify("change", ".ia/invention.json");
    notify("change", "node_modules/p/i.js");
    await vi.advanceTimersByTimeAsync(499);
    expect(reverify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(reverify).toHaveBeenCalledTimes(1);
    expect(reverify).toHaveBeenCalledWith(
      { workspace: "/w", concurrency: 2 },
      controller.signal,
    );
    controller.abort();
    await finished;
    vi.useRealTimers();
    expect(emitter.close).toHaveBeenCalled();
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { watching: "/w" },
      {
        at: "2026-01-01T00:00:00.000Z",
        rebuilt: 2,
        passed: 1,
        remaining: 1,
        phase: "building",
      },
    ]);
  });
});

const harness = (results: readonly unknown[]) => {
  const emitter = Object.assign(new EventEmitter(), { close: vi.fn() });
  let notify: (event: string, filename: string | null) => void = () => {};
  const fakeWatch = ((_path: string, _options: unknown, listener: never) => {
    notify = listener;
    return emitter;
  }) as unknown as typeof watch;
  const gates: (() => void)[] = [];
  const reverify = vi.fn(async () => {
    const index = reverify.mock.calls.length - 1;
    await new Promise<void>((resolve) => gates.push(resolve));
    return ok((results[index] ?? results[0]) as never);
  });
  const lines: string[] = [];
  const controller = new AbortController();
  const finished = runWatchLoop({
    workspace: "/w",
    debounceMs: 100,
    concurrency: 1,
    signal: controller.signal,
    service: { reverify } as never,
    write: (line) => lines.push(line),
    watch: fakeWatch,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
  });
  return {
    emitter,
    reverify,
    lines,
    controller,
    finished,
    change: () => notify("change", "src/a.ts"),
    release: async () => {
      gates.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
};

describe("runWatchLoop scheduling", () => {
  it("prints the exact remaining count, zero when absent", async () => {
    vi.useFakeTimers();
    try {
      const h = harness([
        { phase: "building", remaining: ["1.1", "1.2"] },
        { phase: "done" },
      ]);
      h.change();
      await vi.advanceTimersByTimeAsync(101);
      await h.release();
      h.change();
      await vi.advanceTimersByTimeAsync(101);
      await h.release();
      h.controller.abort();
      await h.finished;
      expect(h.lines.slice(1).map((line) => JSON.parse(line))).toEqual([
        {
          at: "2026-01-01T00:00:00.000Z",
          rebuilt: 0,
          passed: 0,
          remaining: 2,
          phase: "building",
        },
        {
          at: "2026-01-01T00:00:00.000Z",
          rebuilt: 0,
          passed: 0,
          remaining: 0,
          phase: "done",
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs again for a change arriving after a run has completed", async () => {
    vi.useFakeTimers();
    try {
      const h = harness([{ phase: "done" }]);
      h.change();
      await vi.advanceTimersByTimeAsync(101);
      await h.release();
      expect(h.reverify).toHaveBeenCalledTimes(1);
      h.change();
      await vi.advanceTimersByTimeAsync(101);
      expect(h.reverify).toHaveBeenCalledTimes(2);
      await h.release();
      h.controller.abort();
      await h.finished;
    } finally {
      vi.useRealTimers();
    }
  });

  it("queues exactly one re-run for changes arriving during a run", async () => {
    vi.useFakeTimers();
    try {
      const h = harness([{ phase: "done" }]);
      h.change();
      await vi.advanceTimersByTimeAsync(101);
      expect(h.reverify).toHaveBeenCalledTimes(1);
      h.change();
      h.change();
      await vi.advanceTimersByTimeAsync(500);
      expect(h.reverify).toHaveBeenCalledTimes(1);
      await h.release();
      expect(h.reverify).toHaveBeenCalledTimes(2);
      await h.release();
      await vi.advanceTimersByTimeAsync(500);
      expect(h.reverify).toHaveBeenCalledTimes(2);
      h.controller.abort();
      await h.finished;
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the loop when the watcher errors", async () => {
    const h = harness([{ phase: "done" }]);
    h.emitter.emit("error", new Error("boom"));
    await h.finished;
    expect(h.emitter.close).toHaveBeenCalled();
    expect(h.controller.signal.aborted).toBe(false);
  });
});
