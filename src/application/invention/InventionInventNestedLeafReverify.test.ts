import { describe, expect, it, vi } from "vitest";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { ok } from "../../domain/result.js";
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
  nestedTally,
} from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import {
  settleNestedLeaf,
  type NestedRoundScope,
} from "./InventionInventNestedLeaf.js";
import type { NestedReverify } from "./InventionNestedChild.js";

const MM = childOf("mm");
const LEAF: NestedLeaf = { node_id: "1.1", path: "mm" };
const NO_PIN = "the invention in mm has no pin now.";
const UNPINNED = "nested invention in mm is not pinned:";
const FAILED = "Node 1's rebuild ran and its tests failed.";

type Env = ReturnType<typeof nestedWorkspaces>;

/**
 * The workspaces of a parent whose leaf 1.1 is the nested invention in `mm`. The child is complete
 * by its ledger and its files changed on disk, so its pin has no digest.
 */
const changedChild = (): Env => {
  const env = nestedWorkspaces();
  env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm")));
  env.ledgers.set(MM, childLedger(ON_DISK));
  env.changed.add(MM);
  return env;
};

/** Settle leaf 1.1 in one nested round over the parent's ledger. */
const settle = (
  env: Env,
  run: NestedRoundScope["run"],
  tally: NestedRoundScope["tally"],
) =>
  settleNestedLeaf(
    {
      context: env.context,
      request: nestedInput(),
      tally,
      run,
      ledger: parentLedger(nestedLeaf("mm")),
    },
    LEAF,
  );

describe("settleNestedLeaf with a complete child whose files changed", () => {
  it("reverifies the child and does not invent it", async () => {
    const env = changedChild();
    const child = childLedger(ON_DISK);
    const invent = childRun(env);
    const reverify = vi.fn<NestedReverify>(async () =>
      ok({ ...projectInvention(child), limitations: [FAILED] }),
    );
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0, reverify }, tally);
    expect(settled).toEqual({ progressed: false });
    expect(invent).not.toHaveBeenCalled();
    expect(reverify.mock.calls.map((call) => call[1])).toEqual([MM]);
    expect(tally.nested?.[0]).toMatchObject({ pinned: false, moved: false });
    expect(tally.refusals.get("1.1")).toBe(
      `${UNPINNED} ${NO_PIN} Its run ended with: ${FAILED}`,
    );
  });

  it("hands a child that the reverify left unfinished to invent in the next round", async () => {
    const env = changedChild();
    const open = childLedger();
    const invent = childRun(env);
    // A rebuild failed, so the child's ledger is no longer complete.
    const reverify = vi.fn<NestedReverify>(async (_context, workspace) => {
      env.ledgers.set(workspace, open);
      return ok({ ...projectInvention(open), limitations: [FAILED] });
    });
    const tally = nestedTally();
    const run = { invent, depth: 0, reverify };
    expect(await settle(env, run, tally)).toEqual({ progressed: true });
    expect(invent).not.toHaveBeenCalled();
    expect(tally.refusals.get("1.1")).toBe(
      `${UNPINNED} ${NO_PIN} Its run ended with: ${FAILED}`,
    );
    // The next round invents the child, which moves nothing here; the one after leaves it alone.
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(reverify).toHaveBeenCalledTimes(1);
    expect(invent.mock.calls.map((call) => call[1].workspace)).toEqual([MM]);
    expect(tally.nested?.map((row) => row.moved)).toEqual([true, false]);
    expect(tally.refusals.get("1.1")).toBe(`${UNPINNED} ${NO_PIN}`);
  });

  it("does not run again a child whose ledger a refused rebuild left complete", async () => {
    const env = changedChild();
    const invent = childRun(env);
    // The answer counts the changed node, so its phase is `building`; the ledger is as it was.
    const stale = new Set(["1"]);
    const answer = projectInvention(childLedger(ON_DISK), { stale });
    const reverify = vi.fn<NestedReverify>(async () => ok(answer));
    const tally = nestedTally();
    const run = { invent, depth: 0, reverify };
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(await settle(env, run, tally)).toEqual({ progressed: false });
    expect(reverify).toHaveBeenCalledTimes(1);
    expect(invent).not.toHaveBeenCalled();
    expect(tally.nested).toMatchObject([{ phase: "building", moved: false }]);
  });
});
