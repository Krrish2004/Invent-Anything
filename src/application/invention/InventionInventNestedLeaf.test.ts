import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import {
  NESTED_MAX_DEPTH,
  type NestedLeaf,
} from "../../domain/invention/inventionNested.js";
import { err, ok } from "../../domain/result.js";
import {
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
  nestedTally,
} from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  settleNestedLeaf,
  type NestedRoundScope,
} from "./InventionInventNestedLeaf.js";
import { spentSoFar, type NestedTally } from "./InventionInventSpend.js";
import type { NestedInvent, NestedRunScope } from "./InventionNestedChild.js";

const MM = childOf("mm");
const LEAF: NestedLeaf = { node_id: "1.1", path: "mm" };
const NO_PIN = "the invention in mm has no pin now.";
const UNPINNED = "nested invention in mm is not pinned:";

type Env = ReturnType<typeof nestedWorkspaces>;

/** The workspaces of a parent whose leaf 1.1 is the nested invention in `mm`. */
const parent = (): Env => {
  const env = nestedWorkspaces();
  env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm")));
  return env;
};

/** Settle leaf 1.1 in one nested round over the parent's ledger. */
const settle = (
  env: Env,
  run: NestedRunScope,
  tally: NestedTally,
  over: Partial<NestedRoundScope> = {},
) =>
  settleNestedLeaf(
    {
      context: env.context,
      request: nestedInput(),
      tally,
      run,
      ledger: parentLedger(nestedLeaf("mm")),
      ...over,
    },
    LEAF,
  );

describe("settleNestedLeaf with a child that does not finish", () => {
  it("leaves a note and no pin, and counts the child because it moved", async () => {
    const env = parent();
    const stopped = "A round made no progress, so IA stopped.";
    const invent = childRun(env, childLedger(), { limitations: [stopped] });
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: true });
    expect(invent.mock.calls[0]?.[1].max_usd).toBeUndefined();
    expect(tally.nested).toEqual([
      {
        node_id: "1.1",
        path: "mm",
        phase: "building",
        pinned: false,
        moved: true,
        limitations: [stopped],
      },
    ]);
    expect(tally.refusals.get("1.1")).toBe(
      `${UNPINNED} ${NO_PIN} Its run ended with: ${stopped}`,
    );
    // The pin was asked before and after the run, and the parent's ledger was not written.
    expect(env.pins).toEqual([MM, MM]);
    expect(env.writes).toEqual([]);
    expect(env.ledgers.get(PARENT)?.nodes["1.1"]?.build).toBeNull();
  });

  it("does not run a stuck child a second time in one call", async () => {
    const env = parent();
    env.ledgers.set(MM, childLedger());
    const invent = childRun(env);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(tally.refusals.get("1.1")).toBe(`${UNPINNED} ${NO_PIN}`);
    tally.refusals.set("1.1", "the note of the first round");
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(invent).toHaveBeenCalledTimes(1);
    expect(tally.nested).toHaveLength(1);
    expect(tally.refusals.get("1.1")).toBe("the note of the first round");
  });

  it("notes the reason of a child run that failed", async () => {
    const env = parent();
    const invent = vi.fn<NestedInvent>(async () =>
      err(new AnalysisInputError("invent", { userMessage: "disk gone" })),
    );
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: false });
    expect(tally.nested?.[0]?.reason).toBe("disk gone");
    expect(tally.refusals.get("1.1")).toBe(`${UNPINNED} disk gone`);
  });
});

describe("nested folder shares", () => {
  it.each([
    { maxUsd: 5, spent: 1, expected: 1 },
    { maxUsd: 0.5, spent: 1, expected: 0.5 },
    { maxUsd: undefined, spent: 0, expected: 2 },
    { maxUsd: 5, spent: 2, expected: undefined },
  ])(
    "caps a child at its remaining share and run allowance, %o",
    async ({ maxUsd, spent, expected }) => {
      const env = parent();
      env.ledgers.set(MM, childLedger());
      const invent = childRun(env, childLedger());
      const row = {
        kind: "builder" as const,
        operation: "invent",
        at: new Date().toISOString(),
        attempts: 1,
        ok: true,
        node_id: "1",
        usd: spent,
      };
      const context = {
        ...env.context,
        store: {
          ...env.context.store,
          readBudget: async () => ok({ ceiling_usd: 10, shares: { mm: 0.2 } }),
          readRunRows: async (ws: string) =>
            ok({ rows: ws === MM ? [row] : [] }),
        },
      };
      const tally = nestedTally(maxUsd === undefined ? {} : { maxUsd });
      await settle(env, { invent, depth: 0 }, tally, { context });
      if (expected === undefined) {
        expect(invent).not.toHaveBeenCalled();
        expect(tally.nested?.[0]?.reason).toContain("no budget");
      } else {
        expect(invent.mock.calls[0]?.[1].max_usd).toBe(expected);
      }
    },
  );
});

describe("settleNestedLeaf limits", () => {
  it("starts no child below the third level", async () => {
    const env = parent();
    const invent = childRun(env, childLedger());
    const tally = nestedTally();
    const deep = { invent, depth: NESTED_MAX_DEPTH };
    expect(await settle(env, deep, tally)).toEqual({ progressed: false });
    expect(invent).not.toHaveBeenCalled();
    expect(tally.nested).toBeUndefined();
    expect(tally.refusals.get("1.1")).toBe(
      `${UNPINNED} nested inventions go at most 3 levels deep, so this one was not started`,
    );
    // One level higher the child still runs, at the last level.
    const last = { invent, depth: NESTED_MAX_DEPTH - 1 };
    await settle(env, last, nestedTally());
    expect(invent.mock.calls[0]?.[3]).toBe(NESTED_MAX_DEPTH);
  });

  it("notes a probe that cannot pin and runs nothing", async () => {
    const env = parent();
    const probe = {
      ...env.probe,
      pinOf: undefined,
    } as unknown as InventionBuildProbe;
    const invent = childRun(env);
    const tally = nestedTally();
    const context = { ...env.context, probe };
    const done = await settle(env, { invent, depth: 0 }, tally, { context });
    expect(done).toEqual({ progressed: false });
    expect(invent).not.toHaveBeenCalled();
    expect(tally.refusals.get("1.1")).toContain("it has no pin adapter");
    expect(env.folders.size).toBe(0);
  });

  it("hands the child what is left of the budget and counts its spend", async () => {
    const env = parent();
    const spend = { usd: 3, runs: 4, input_tokens: 40, output_tokens: 8 };
    const invent = childRun(env, childLedger(), { spend });
    const paid = { usd: 2.5, runs: 1, input_tokens: 5, output_tokens: 1 };
    const tally = nestedTally({
      maxUsd: 10,
      planned: [{ node_id: "1", attempts: 1, decided: "split", spend: paid }],
    });
    await settle(env, { invent, depth: 0 }, tally);
    expect(invent.mock.calls[0]?.[1].max_usd).toBe(7.5);
    expect(tally.nested?.[0]?.spend).toEqual(spend);
    expect(spentSoFar(tally)).toMatchObject({ usd: 5.5, runs: 5 });
    expect(tally.overBudget).toBeUndefined();
  });

  it("starts no child once the budget is spent, nested runs included", async () => {
    const env = parent();
    const invent = childRun(env, childLedger());
    const spend = { usd: 3, runs: 2, input_tokens: 0, output_tokens: 0 };
    const other = { node_id: "1.2", path: "fs", pinned: false, moved: true };
    const tally = nestedTally({ maxUsd: 3, nested: [{ ...other, spend }] });
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: false });
    expect(invent).not.toHaveBeenCalled();
    expect(tally.overBudget).toBe(true);
    expect(tally.nested).toHaveLength(1);
    expect(tally.refusals.get("1.1")).toBe(`${UNPINNED} ${NO_PIN}`);
  });

  it("tells the round to stop when the child's planner could not start", async () => {
    const env = parent();
    const invent = childRun(env, undefined, {
      planned: [
        {
          node_id: "1",
          attempts: 0,
          decided: null,
          reason: "The planner could not start: spawn ENOENT",
          not_started: true,
        },
      ],
    });
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: false, stop: true });
    expect(tally.notStarted).toEqual([
      "Node 1.1: the nested invention in mm stopped. Its node 1: the planner could not start (spawn ENOENT), so IA stopped; fix it and rerun.",
    ]);
    expect(tally.refusals.get("1.1")).toBe(
      `${UNPINNED} its planner or builder could not start`,
    );
    // The pin is not asked again once the run must end.
    expect(env.pins).toEqual([MM]);
  });
});
