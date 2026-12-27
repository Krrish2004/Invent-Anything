import { afterEach, expect, it, vi } from "vitest";
import { ShadowQueue } from "./ShadowQueue.js";

const view = (id: string, expires = Date.now() + 30000) => ({
  tool: "tool",
  task: id,
  epoch: 1,
  release: "first",
  expires,
});

afterEach(() => {
  vi.useRealTimers();
});

it("freezes the original pre-action state and expires queued views even when the worker is blocked", () => {
  vi.useFakeTimers();
  const record = vi.fn();
  const queue = new ShadowQueue(record);
  const input = { observations: ["before"] };
  queue.submit(view("one"), input);
  queue.submit(view("two", Date.now() + 25), input);
  queue.submit(view("three"), input);
  input.observations[0] = "after";
  vi.advanceTimersByTime(25);
  expect(record).toHaveBeenCalledWith("tool", "shadow_expired");
  expect(queue.size).toBe(2);
  const first = queue.take()!;
  expect(first.task).toBe("one");
  expect(JSON.parse(first.bytes.toString())).toEqual({
    observations: ["before"],
  });
  queue.discard("tool", "three");
  expect(queue.size).toBe(0);
  expect(record).toHaveBeenCalledWith("tool", "shadow_cancelled");
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds both entry count and serialized bytes and recovers capacity on discard", () => {
  const record = vi.fn();
  const queue = new ShadowQueue(record);
  for (let i = 0; i < 513; i++) queue.submit(view(String(i)), {});
  expect(queue.size).toBe(512);
  expect(record).toHaveBeenCalledWith("tool", "shadow_overflow");
  queue.discard();
  const input = { image: "x".repeat(1024 * 1024) };
  for (let i = 0; i < 16; i++) queue.submit(view(String(i)), input);
  expect(queue.size).toBe(15);
  expect(record).toHaveBeenCalledTimes(2);
  queue.discard("tool", "4");
  queue.submit(view("16"), input);
  expect(queue.size).toBe(15);
  queue.discard();
});
