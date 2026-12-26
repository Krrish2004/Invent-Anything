import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { progressEvent } from "../../domain/invention/inventionProgressEvents.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { err, ok } from "../../domain/result.js";
import {
  ON_DISK,
  PARENT,
  childOf,
  nestedLeaf,
  nestedWorkspaces,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import {
  childLedger,
  childRun,
  nestedInput,
} from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import {
  buildNestedChild,
  type NestedInvent,
  type NestedReverify,
  type NestedRunScope,
} from "./InventionNestedChild.js";

const MM = childOf("mm");

/** Work on leaf 1.1 of a parent whose 1.1 is the nested invention in `mm`. */
const build = (context: InventionServiceContext, run: NestedRunScope) =>
  buildNestedChild(
    context,
    {
      request: nestedInput(),
      ledger: parentLedger(nestedLeaf("mm")),
      leaf: { node_id: "1.1", path: "mm" },
    },
    run,
  );

describe("buildNestedChild reverify", () => {
  it("reverifies a child whose ledger is complete and does not invent it", async () => {
    const env = nestedWorkspaces();
    const child = childLedger(ON_DISK);
    env.ledgers.set(MM, child);
    const invent = childRun(env);
    const limitations = ["Node 1's rebuild ran and its tests failed."];
    const reverify = vi.fn<NestedReverify>(async () =>
      ok({ ...projectInvention(child), limitations }),
    );
    const { signal } = new AbortController();
    const run = { invent, depth: 0, signal, reverify };
    const built = await build(env.context, run);
    expect(invent).not.toHaveBeenCalled();
    expect(reverify).toHaveBeenCalledTimes(1);
    expect(reverify.mock.calls[0]?.slice(1)).toEqual([MM, signal]);
    expect(built).toEqual({
      row: {
        node_id: "1.1",
        path: "mm",
        phase: "complete",
        pinned: false,
        moved: false,
        limitations,
      },
    });
  });

  it("runs the reverify workflow itself when none is passed in", async () => {
    const env = nestedWorkspaces();
    env.ledgers.set(MM, childLedger(ON_DISK));
    const invent = childRun(env);
    const built = await build(env.context, { invent, depth: 0 });
    expect(invent).not.toHaveBeenCalled();
    // The workflow loads the child's ledger through the store and finds its files as recorded.
    expect(env.reads).toContain(MM);
    expect(env.reads).not.toContain(PARENT);
    // The row has no reason: the reverify request, its limit of 500 included, was accepted.
    expect(built).toEqual({
      row: {
        node_id: "1.1",
        path: "mm",
        phase: "complete",
        pinned: false,
        moved: false,
      },
    });
  });
});

describe("buildNestedChild failed runs", () => {
  it("turns a failed run into the reason and keeps what the ledger shows", async () => {
    const env = nestedWorkspaces();
    const failure = "No test runner is configured or detected.";
    const invent = vi.fn<NestedInvent>(async (_context, request) => {
      env.ledgers.set(request.workspace, childLedger());
      return err(new AnalysisInputError("invent", { userMessage: failure }));
    });
    const built = await build(env.context, { invent, depth: 0 });
    expect(built.row).toMatchObject({
      phase: "building",
      moved: true,
      reason: failure,
    });
    expect(built.notStarted).toBeUndefined();
  });

  it("says when the child's builder could not start", async () => {
    const env = nestedWorkspaces();
    const stalled = {
      node_id: "1",
      attempts: 0,
      passed: false,
      reason: "The builder could not start: spawn ENOENT",
      not_started: true as const,
    };
    const invent = childRun(env, childLedger(), { dispatched: [stalled] });
    const built = await build(env.context, { invent, depth: 0 });
    expect(built.notStarted).toBe(
      "Node 1.1: the nested invention in mm stopped. Its node 1: the builder could not start (spawn ENOENT), so IA stopped; fix it and rerun.",
    );
    expect(built.row.moved).toBe(true);
  });
});

describe("buildNestedChild progress", () => {
  it("forwards the child's events with the folder in the operation", async () => {
    const env = nestedWorkspaces();
    const invent = vi.fn<NestedInvent>(async (context, request) => {
      const counts = { done: 1, total: 2 };
      context.progress?.(progressEvent("invent", "round", counts));
      // A run one level further down has already named its own folder.
      context.progress?.(progressEvent("invent@fs", "round", counts));
      env.ledgers.set(request.workspace, childLedger());
      return ok(projectInvention(childLedger()));
    });
    await build(env.context, { invent, depth: 0 });
    expect(env.events.map((event) => event.operation)).toEqual([
      "invent@mm",
      "invent@mm/fs",
    ]);
    expect(env.events[0]).toMatchObject({ event: "round", done: 1, total: 2 });
  });

  it("gives the child the same ports, and no progress function when the parent has none", async () => {
    const env = nestedWorkspaces();
    const { store, probe, queue } = env.context;
    const invent = childRun(env, childLedger());
    await build({ store, probe, queue }, { invent, depth: 0 });
    const context = invent.mock.calls[0]?.[0];
    expect(context?.store).toBe(store);
    expect(context?.probe).toBe(probe);
    expect(context?.queue).toBe(queue);
    expect(Object.keys(context ?? {})).toEqual(["store", "probe", "queue"]);
  });
});
