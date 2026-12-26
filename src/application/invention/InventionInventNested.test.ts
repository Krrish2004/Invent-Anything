import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { nestedDigest } from "../../domain/invention/inventionNestedDigest.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { INVENTION_STOPPED } from "../../domain/invention/inventionRunOwners.js";
import { err, ok } from "../../domain/result.js";
import {
  FACT,
  ON_DISK,
  PARENT,
  UNDECIDED,
  childOf,
  nestedLeaf,
  nestedWorkspaces,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import {
  childLedger,
  childRun,
  nestedInput,
  nestedTally,
} from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import { nestedRound } from "./InventionInventNested.js";
import type { NestedInvent } from "./InventionNestedChild.js";

const MM = childOf("mm");
const FS = childOf("fs");
const NOT_STARTED = {
  node_id: "1",
  attempts: 0,
  decided: null,
  reason: "The planner could not start: spawn ENOENT",
  not_started: true as const,
};

/** The workspaces of a parent whose leaves 1.1 and 1.2 are the nested inventions in `mm` and `fs`. */
const twoParts = () => {
  const env = nestedWorkspaces();
  env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm"), nestedLeaf("fs")));
  return env;
};

describe("nestedRound without work", () => {
  it("gives 0 and calls nothing for a parent with no nested leaf", async () => {
    const env = nestedWorkspaces();
    env.ledgers.set(PARENT, parentLedger(FACT));
    const invent = childRun(env);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(0));
    expect(invent).not.toHaveBeenCalled();
    // The parent's ledger is loaded once, and nothing else is read, asked, made or sent.
    expect(env.reads).toEqual([PARENT]);
    expect([env.writes, env.pins, env.events]).toEqual([[], [], []]);
    expect(env.folders.size).toBe(0);
    expect(tally.nested).toBeUndefined();
    expect(tally.refusals.size).toBe(0);
  });

  it("gives 0 while the parent's decomposition is open", async () => {
    const env = nestedWorkspaces();
    env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm"), UNDECIDED));
    const invent = childRun(env);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(0));
    expect(invent).not.toHaveBeenCalled();
    expect([env.pins, env.events]).toEqual([[], []]);
    expect(tally.refusals.size).toBe(0);
  });

  it("fails only when the parent's ledger cannot be loaded", async () => {
    const env = nestedWorkspaces();
    const run = { invent: childRun(env), depth: 0 };
    const result = await nestedRound(
      env.context,
      nestedInput(),
      nestedTally(),
      run,
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.userMessage).toContain(
      "no invention yet",
    );
  });

  it("leaves a complete leaf alone while its child gives the pinned digest", async () => {
    const env = nestedWorkspaces();
    const child = childLedger(ON_DISK);
    const pinned = nestedDigest(child) ?? "";
    env.ledgers.set(MM, child);
    env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm", { pinned })));
    const invent = childRun(env);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(0));
    expect(pinned).toMatch(/^[0-9a-f]{64}$/u);
    expect(invent).not.toHaveBeenCalled();
    expect(env.pins).toEqual([MM]);
    expect([env.events, env.writes]).toEqual([[], []]);
    expect(tally.refusals.size).toBe(0);
  });
});

describe("nestedRound over several leaves", () => {
  it("works in post-order, goes on after a failed child run and skips a stuck child", async () => {
    const env = twoParts();
    const invent = vi.fn<NestedInvent>(async (_context, request) => {
      if (request.workspace === MM)
        return err(new AnalysisInputError("invent", { userMessage: "gone" }));
      env.ledgers.set(request.workspace, childLedger());
      return ok(projectInvention(childLedger()));
    });
    const tally = nestedTally();
    const first = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, first);
    expect(result).toEqual(ok(1));
    expect(invent.mock.calls.map((call) => call[1].workspace)).toEqual([
      MM,
      FS,
    ]);
    expect(
      tally.nested?.map((row) => [row.node_id, row.moved, row.reason]),
    ).toEqual([
      ["1.1", false, "gone"],
      ["1.2", true, undefined],
    ]);
    expect(tally.refusals.get("1.1")).toBe(
      "nested invention in mm is not pinned: gone",
    );
    expect(tally.refusals.get("1.2")).toContain("in fs is not pinned");
    expect(env.writes).toEqual([]);
    // The next round leaves the stuck child alone and runs the one that moved; nothing moves now.
    const idle = childRun(env);
    const second = { invent: idle, depth: 0 };
    const again = await nestedRound(env.context, nestedInput(), tally, second);
    expect(again).toEqual(ok(0));
    expect(idle.mock.calls.map((call) => call[1].workspace)).toEqual([FS]);
    expect(tally.refusals.get("1.1")).toBe(
      "nested invention in mm is not pinned: gone",
    );
  });

  it("stops the round when a child's planner could not start", async () => {
    const env = twoParts();
    const invent = childRun(env, undefined, { planned: [NOT_STARTED] });
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(0));
    expect(invent).toHaveBeenCalledTimes(1);
    expect(tally.notStarted).toEqual([
      "Node 1.1: the nested invention in mm stopped. Its node 1: the planner could not start (spawn ENOENT), so IA stopped; fix it and rerun.",
    ]);
    expect(tally.refusals.get("1.2")).toBe(
      "nested invention in fs is not pinned: the run stopped before its turn",
    );
    expect(env.events.map((event) => event.node_id)).toEqual(["1.1"]);
  });
});

describe("nestedRound cancel and progress", () => {
  it("honors the parent's stop file between sibling runs", async () => {
    const env = twoParts();
    const invent = childRun(env, childLedger());
    const stopRequested = async (ws: string) =>
      ws === PARENT && invent.mock.calls.length > 0;
    const probe = { ...env.context.probe, stopRequested };
    const tally = nestedTally();
    await nestedRound({ ...env.context, probe }, nestedInput(), tally, {
      invent,
      depth: 0,
    });
    expect(invent).toHaveBeenCalledTimes(1);
    expect(tally.notStarted).toEqual([INVENTION_STOPPED]);
    expect(tally.nested?.map((row) => row.path)).toEqual(["mm"]);
  });

  it("stops at a cancelled signal before the next child", async () => {
    const env = twoParts();
    const controller = new AbortController();
    const { signal } = controller;
    const invent = vi.fn<NestedInvent>(async (_context, request) => {
      controller.abort();
      env.ledgers.set(request.workspace, childLedger());
      return ok(projectInvention(childLedger()));
    });
    const tally = nestedTally();
    const run = { invent, depth: 0, signal };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(1));
    expect(invent).toHaveBeenCalledTimes(1);
    expect(invent.mock.calls[0]?.[2]).toBe(signal);
    expect(tally.cancelled).toBe(true);
    expect([...tally.refusals.keys()]).toEqual(["1.1", "1.2"]);
  });

  it("runs nothing under a signal that is already cancelled", async () => {
    const env = twoParts();
    const controller = new AbortController();
    controller.abort();
    const invent = childRun(env, childLedger());
    const tally = nestedTally();
    const run = { invent, depth: 0, signal: controller.signal };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(0));
    expect(invent).not.toHaveBeenCalled();
    expect(tally.cancelled).toBe(true);
    expect([env.pins, env.events]).toEqual([[], []]);
    expect([...tally.refusals.keys()]).toEqual(["1.1", "1.2"]);
  });

  it("emits one nested event per leaf, after the events of its child", async () => {
    const env = twoParts();
    const invent = vi.fn<NestedInvent>(async (context, request) => {
      const counts = { done: 1, total: 20 };
      context.progress?.(progressEvent("invent", "round", counts));
      env.ledgers.set(request.workspace, childLedger());
      return ok(projectInvention(childLedger()));
    });
    const run = { invent, depth: 0 };
    await nestedRound(env.context, nestedInput(), nestedTally(), run);
    expect(
      env.events.map((event) => [
        event.operation,
        event.event,
        event.done,
        event.total,
        event.node_id,
      ]),
    ).toEqual([
      ["invent@mm", "round", 1, 20, undefined],
      ["invent", "nested", 1, 2, "1.1"],
      ["invent@fs", "round", 1, 20, undefined],
      ["invent", "nested", 2, 2, "1.2"],
    ]);
  });
});
