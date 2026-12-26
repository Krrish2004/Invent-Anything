import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { NESTED_GOAL_MARK } from "../../domain/invention/inventionNestedRequest.js";
import { nestedPathProblem } from "../../domain/invention/inventionNestedSource.js";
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
import {
  buildNestedChild,
  type NestedRunScope,
} from "./InventionNestedChild.js";

const MM = childOf("mm");
const LEAF: NestedLeaf = { node_id: "1.1", path: "mm" };

type Env = ReturnType<typeof nestedWorkspaces>;

/** Work on leaf 1.1 of a parent whose 1.1 is the nested invention in `mm`. */
const build = (
  env: Env,
  run: NestedRunScope,
  over: {
    readonly leaf?: NestedLeaf;
    readonly budgetUsd?: number;
    readonly request?: Record<string, unknown>;
  } = {},
) =>
  buildNestedChild(
    env.context,
    {
      request: nestedInput(over.request),
      ledger: parentLedger(nestedLeaf("mm")),
      leaf: over.leaf ?? LEAF,
      ...(over.budgetUsd !== undefined && { budgetUsd: over.budgetUsd }),
    },
    run,
  );

describe("buildNestedChild folder", () => {
  it("refuses a folder that cannot hold a nested invention and touches nothing", async () => {
    const env = nestedWorkspaces();
    const invent = childRun(env, childLedger(ON_DISK));
    const leaf = { node_id: "1.1", path: ".ia/mm" };
    const built = await build(env, { invent, depth: 0 }, { leaf });
    expect(built).toEqual({
      row: {
        node_id: "1.1",
        path: ".ia/mm",
        pinned: false,
        moved: false,
        reason: nestedPathProblem(".ia/mm"),
      },
    });
    expect(invent).not.toHaveBeenCalled();
    expect(env.folders.size).toBe(0);
    expect(env.reads).toEqual([]);
  });

  it("makes the folder through the probe and names the child by its answer", async () => {
    const real = "/real/parent/mm";
    const nestedWorkspace = vi.fn(async () => ok(real));
    const env = nestedWorkspaces({ probe: { nestedWorkspace } });
    const invent = childRun(env, childLedger(ON_DISK));
    const built = await build(env, { invent, depth: 0 });
    expect(nestedWorkspace).toHaveBeenCalledWith(PARENT, "mm", "invent", true);
    expect(invent.mock.calls[0]?.[1].workspace).toBe(real);
    expect(env.ledgers.has(real)).toBe(true);
    expect(env.ledgers.has(MM)).toBe(false);
    expect(built.row).toMatchObject({ phase: "complete", moved: true });
  });

  it("joins the path and reads through the store when the probe has no linked ports", async () => {
    const env = nestedWorkspaces({ linked: false });
    const invent = childRun(env, childLedger());
    const built = await build(env, { invent, depth: 0 });
    expect(invent.mock.calls[0]?.[1].workspace).toBe(MM);
    expect(env.reads).toEqual([MM, MM]);
    expect(built.row).toMatchObject({ phase: "building", moved: true });
  });

  it("turns a folder the probe refuses into the reason of the row", async () => {
    const refusal = "mm passes through a link that leaves the workspace.";
    const nestedWorkspace = async () =>
      err(new AnalysisInputError("invent", { userMessage: refusal }));
    const env = nestedWorkspaces({ probe: { nestedWorkspace } });
    const invent = childRun(env);
    const built = await build(env, { invent, depth: 0 });
    expect(built.row).toMatchObject({ moved: false, reason: refusal });
    expect(invent).not.toHaveBeenCalled();
  });
});

describe("buildNestedChild invents", () => {
  it("invents a new child one level down from the parent's leaf", async () => {
    const env = nestedWorkspaces();
    const spend = { usd: 1.5, runs: 3, input_tokens: 30, output_tokens: 6 };
    const limitations = ["A round made no progress, so IA stopped."];
    const invent = childRun(env, childLedger(), { spend, limitations });
    const { signal } = new AbortController();
    const leaf: NestedLeaf = { ...LEAF, runner: "c" };
    const run = { invent, depth: 1, signal };
    const built = await build(env, run, { leaf, budgetUsd: 4 });
    expect(invent).toHaveBeenCalledTimes(1);
    const [, sent, passed, depth] = invent.mock.calls[0]!;
    expect(sent).toMatchObject({
      workspace: MM,
      name: "Memory manager",
      runner: "c",
      max_usd: 4,
      max_nodes: 100,
      rounds: 20,
    });
    expect(sent.goal).toContain(NESTED_GOAL_MARK);
    expect(sent.goal).toContain("src/api.h declares the entry points.");
    expect(passed).toBe(signal);
    expect(depth).toBe(2);
    expect(built).toEqual({
      row: {
        node_id: "1.1",
        path: "mm",
        phase: "building",
        pinned: false,
        moved: true,
        limitations,
        spend,
      },
    });
    // The child was read past the store, and its folder was made first.
    expect(env.reads).toEqual([]);
    expect(env.folders.has(MM)).toBe(true);
  });

  it("gives the child the parent's planner and builder", async () => {
    const env = nestedWorkspaces();
    env.configs.set(PARENT, {
      planner: {
        preset: "claude",
        model: "opus",
        timeout_ms: 1000,
        attempts: 2,
      },
      builder: {
        preset: "claude",
        model: "haiku",
        concurrency: 2,
        timeout_ms: 1000,
        attempts: 1,
      },
    });
    const invent = childRun(env, childLedger());
    await build(env, { invent, depth: 0 });
    const sent = invent.mock.calls[0]?.[1];
    expect(sent?.planner).toMatchObject({ preset: "claude", model: "opus" });
    expect(sent?.builder).toMatchObject({ model: "haiku", concurrency: 2 });
    // A planner of the request itself wins over the parent's config.
    const request = { planner: { command: ["plan"] } };
    await build(env, { invent, depth: 0 }, { request });
    expect(invent.mock.calls[1]?.[1].planner?.command).toEqual(["plan"]);
    expect(invent.mock.calls[1]?.[1].builder?.model).toBe("haiku");
  });

  it("does not start a child whose request cannot be built", async () => {
    const env = nestedWorkspaces();
    const invent = childRun(env, childLedger());
    const built = await build(env, { invent, depth: 0 }, { budgetUsd: 0 });
    expect(built.row).toMatchObject({
      moved: false,
      reason: "no budget is left for the nested invention",
    });
    expect(invent).not.toHaveBeenCalled();
  });
});
