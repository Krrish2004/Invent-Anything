import { describe, expect, it, vi } from "vitest";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { runPool, withRoots } from "./InventionSurveyWorkers.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("runPool", () => {
  it("runs at most one item per worker and keeps item order", async () => {
    let active = 0;
    let peak = 0;
    const work = async (item: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await tick();
      active -= 1;
      return item * 2;
    };
    const results = await runPool([1, 2, 3, 4, 5], [work, work], () => false);
    expect(results).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });

  it("stops starting items after a failed result", async () => {
    const seen: number[] = [];
    const work = async (item: number) => {
      seen.push(item);
      return item === 2;
    };
    const results = await runPool([1, 2, 3, 4], [work], (failed) => failed);
    expect(seen).toEqual([1, 2]);
    expect(results).toEqual([false, true, undefined, undefined]);
  });

  it("rethrows a thrown error once the running items settle", async () => {
    const work = async (item: number) => {
      if (item === 1) throw new Error("boom");
      return item;
    };
    await expect(runPool([1, 2], [work, work], () => false)).rejects.toThrow(
      "boom",
    );
  });
});

describe("withRoots", () => {
  const scope = { workspace: "/ws", operation: "op", isolate: true, count: 2 };

  it("uses the workspace itself without isolate", async () => {
    const sandbox = vi.fn();
    const use = vi.fn(async (roots: readonly string[]) => ok(roots));
    const result = await withRoots(
      { sandbox } as unknown as InventionBuildProbe,
      { ...scope, isolate: false },
      use,
    );
    expect(result).toEqual(ok(["/ws"]));
    expect(sandbox).not.toHaveBeenCalled();
  });

  it("creates one sandbox per worker and disposes all, even when use throws", async () => {
    const dispose = vi.fn(async () => {});
    let n = 0;
    const sandbox = vi.fn(async () => ok({ root: `/box${(n += 1)}`, dispose }));
    const probe = { sandbox } as unknown as InventionBuildProbe;
    const roots = await withRoots(probe, scope, async (r) => ok(r));
    expect(roots).toEqual(ok(["/box1", "/box2"]));
    expect(dispose).toHaveBeenCalledTimes(2);
    await expect(
      withRoots(probe, scope, async () => {
        throw new Error("x");
      }),
    ).rejects.toThrow("x");
    expect(dispose).toHaveBeenCalledTimes(4);
  });

  it("disposes the sandboxes already made when a later one fails", async () => {
    const dispose = vi.fn(async () => {});
    const failure = err(new Error("no space") as never);
    const sandbox = vi
      .fn()
      .mockResolvedValueOnce(ok({ root: "/box1", dispose }))
      .mockResolvedValueOnce(failure);
    const use = vi.fn();
    const result = await withRoots(
      { sandbox } as unknown as InventionBuildProbe,
      scope,
      use,
    );
    expect(result.ok).toBe(false);
    expect(use).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
